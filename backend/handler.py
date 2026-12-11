"""Public mural suggestions and organizer review."""
import base64
import hashlib
import hmac
import json
import os
import re
import time
import uuid
from datetime import datetime, timezone
from functools import lru_cache

import boto3
from botocore.exceptions import ClientError

DB = boto3.client("dynamodb")
TABLE = os.environ["TABLE_NAME"]
ALLOWED = set(os.environ["ALLOWED_ORIGINS"].split(","))
SSM = boto3.client("ssm")
DAY = 86400
RECORD_ID = re.compile(r"\d{13}-[0-9a-f]{32}")


@lru_cache(maxsize=1)
def review_hash():
    value = SSM.get_parameter(Name="/familiar-faces/review-key-hash", WithDecryption=True)
    return value["Parameter"]["Value"]


def string(value):
    return {"S": value}


def number(value):
    return {"N": str(value)}


def key(category, value):
    return {"category": string(category), "key": string(str(value))}


def response(status, data, origin, cache="no-store"):
    headers = {"Content-Type": "application/json; charset=utf-8",
               "Cache-Control": cache, "Vary": "Origin",
               "X-Content-Type-Options": "nosniff"}
    if origin in ALLOWED:
        headers["Access-Control-Allow-Origin"] = origin
    return {"statusCode": status, "headers": headers,
            "body": json.dumps(data, ensure_ascii=False) if data is not None else ""}


def parse_body(event):
    try:
        raw = event.get("body") or ""
        if len(raw) > 10800:
            return None
        if event.get("isBase64Encoded"):
            raw = base64.b64decode(raw, validate=True).decode()
        if len(raw.encode()) > 8000:
            return None
        data = json.loads(raw)
        return data if isinstance(data, dict) else None
    except (ValueError, TypeError, UnicodeError):
        return None


def text(data, name, limit):
    value = data.get(name)
    return value.strip() if isinstance(value, str) and len(value) <= limit else ""


def items(category):
    args = {"TableName":TABLE, "ConsistentRead":True, "KeyConditionExpression":"category = :category",
            "ExpressionAttributeValues":{":category":string(category)}}
    while True:
        page = DB.query(**args)
        yield from page["Items"]
        if "LastEvaluatedKey" not in page:
            break
        args["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def get(category, value):
    return DB.get_item(TableName=TABLE, Key=key(category,value), ConsistentRead=True).get("Item")


def submit(event):
    data = parse_body(event)
    if data is None:
        return 400, {"error":"Please send a valid suggestion."}
    if data.get("website"):
        return 201, {"ok":True}
    portrait = data.get("portrait")
    name, evidence, email = (text(data, field, limit) for field,limit in
                             (("name",100),("evidence",1200),("email",254)))
    if type(portrait) is not int or not 1 <= portrait <= 16942 or not name or not evidence:
        return 400, {"error":"Choose a portrait and provide a name and how you know them."}
    if data.get("email") and not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        return 400, {"error":"Enter a valid email or leave it blank."}
    now = int(time.time())
    address = event["requestContext"]["http"]["sourceIp"]
    day = datetime.fromtimestamp(now,timezone.utc).date().isoformat()
    visitor = hmac.new(bytes.fromhex(review_hash()), f"visitor:{day}:{address}".encode(), hashlib.sha256).hexdigest()
    receipt = f"{int(time.time()*1000):013d}-{uuid.uuid4().hex}"
    item = {**key("suggestion",receipt), "portrait":number(portrait), "name":string(name),
            "evidence":string(evidence), "email":string(email), "state":string("pending")}
    try:
        DB.transact_write_items(TransactItems=[
            {"Update":{"TableName":TABLE,"Key":key("limit",visitor),
                       "UpdateExpression":"SET expires = :expires ADD submissions :one",
                       "ConditionExpression":"attribute_not_exists(submissions) OR submissions < :limit",
                       "ExpressionAttributeValues":{":expires":number(now+2*DAY),":one":number(1),":limit":number(75)}}},
            {"Put":{"TableName":TABLE,"Item":item,"ConditionExpression":"attribute_not_exists(#key)",
                    "ExpressionAttributeNames":{"#key":"key"}}}])
    except ClientError as exc:
        reasons = exc.response.get("CancellationReasons",[])
        if reasons and reasons[0].get("Code") == "ConditionalCheckFailed":
            return 429, {"error":"You’ve reached today’s submission limit."}
        raise
    return 201, {"ok":True}


def suggestion_update(receipt, state):
    return {"Update":{"TableName":TABLE, "Key":key("suggestion",receipt),
                      "UpdateExpression":"SET #state = :state",
                      "ConditionExpression":"attribute_exists(#key)",
                      "ExpressionAttributeNames":{"#state":"state","#key":"key"},
                      "ExpressionAttributeValues":{":state":string(state)}}}


def decide(event):
    data = parse_body(event) or {}
    receipt, state = data.get("id"), data.get("state")
    if not isinstance(receipt,str) or not RECORD_ID.fullmatch(receipt) or state not in ("approved","pending","declined"):
        return 400, {"error":"Choose a valid review action."}
    suggestion = get("suggestion",receipt)
    if suggestion is None:
        return 404, {"error":"This suggestion was not found."}
    portrait = suggestion["portrait"]["N"]
    published = get("public",portrait)
    previous = published["receipt"]["S"] if published else None
    commands = [suggestion_update(receipt,state)]
    if state == "approved":
        if previous and previous != receipt:
            commands.append(suggestion_update(previous,"pending"))
        put = {"TableName":TABLE,"Item":{**key("public",portrait),"name":suggestion["name"],"receipt":string(receipt)}}
        if previous:
            put.update(ConditionExpression="receipt = :old", ExpressionAttributeValues={":old":string(previous)})
        else:
            put["ConditionExpression"] = "attribute_not_exists(receipt)"
        commands.append({"Put":put})
    elif previous == receipt:
        commands.append({"Delete":{"TableName":TABLE,"Key":key("public",portrait),
                                   "ConditionExpression":"receipt = :old",
                                   "ExpressionAttributeValues":{":old":string(receipt)}}})
    else:
        condition = {"TableName":TABLE,"Key":key("public",portrait)}
        if previous:
            condition.update(ConditionExpression="receipt = :old", ExpressionAttributeValues={":old":string(previous)})
        else:
            condition["ConditionExpression"] = "attribute_not_exists(receipt)"
        commands.append({"ConditionCheck":condition})
    try:
        DB.transact_write_items(TransactItems=commands)
    except ClientError as exc:
        reasons = exc.response.get("CancellationReasons",[])
        if any(reason.get("Code") in {"ConditionalCheckFailed","TransactionConflict"} for reason in reasons):
            return 409, {"error":"This portrait changed during review. Reload the queue and try again."}
        raise
    return 200, {"ok":True}


def handler(event, context):
    headers = {name.lower():value for name,value in (event.get("headers") or {}).items()}
    origin = headers.get("origin")
    method = event["requestContext"]["http"]["method"]
    path = event.get("rawPath")
    if path not in ("/api/portraits","/api/suggestions","/api/review"):
        return response(404,{"error":"Page not found."},origin)
    if method == "OPTIONS":
        if origin not in ALLOWED:
            return response(403,{"error":"Origin is not allowed."},origin)
        result = response(204,None,origin)
        result["headers"].update({"Access-Control-Allow-Methods":"GET, POST, OPTIONS",
                                  "Access-Control-Allow-Headers":"Content-Type, Authorization",
                                  "Access-Control-Max-Age":"600"})
        return result
    try:
        if path == "/api/portraits" and method == "GET":
            data = [{"portrait":int(item["key"]["S"]),"name":item["name"]["S"]} for item in items("public")]
            return response(200,data,origin,"public, max-age=15")
        if method == "POST" and (origin not in ALLOWED or
                                 headers.get("content-type","").split(";")[0] != "application/json"):
            return response(403,{"error":"Open the project site to send this request."},origin)
        if path == "/api/suggestions" and method == "POST":
            status, data = submit(event)
            return response(status,data,origin)
        if path == "/api/review":
            auth = headers.get("authorization","")
            digest = hashlib.sha256(auth[7:].encode()).hexdigest() if auth.startswith("Bearer ") else ""
            if not hmac.compare_digest(digest,review_hash()):
                return response(401,{"error":"Enter a valid organizer key."},origin)
            if method == "POST":
                status, data = decide(event)
                return response(status,data,origin)
            if method == "GET":
                data = [{"id":item["key"]["S"],"portrait":int(item["portrait"]["N"]),
                         **{field:item[field]["S"] for field in ("name","evidence","email","state")}}
                        for item in items("suggestion") if item["state"]["S"] != "declined"]
                return response(200,sorted(data,key=lambda item:(item["state"] != "pending",item["id"])),origin)
        return response(405,{"error":"Method not allowed."},origin)
    except ClientError as exc:
        print(exc.response["Error"]["Code"])
        return response(503,{"error":"The service is temporarily unavailable. Please try again."},origin)
