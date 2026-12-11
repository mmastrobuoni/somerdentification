#!/usr/bin/env bash
set -euo pipefail

function_name=familiar-faces-somerville
runtime_role=arn:aws:iam::396465334174:role/familiar-faces-somerville
work_dir=$(mktemp -d)
trap 'rm -r "$work_dir"' EXIT
zip -q -j "$work_dir/function.zip" backend/handler.py

if aws lambda get-function --function-name "$function_name" --query 'Configuration.FunctionName' --output text > /dev/null 2>"$work_dir/function-error"; then
  aws lambda update-function-code --function-name "$function_name" \
    --zip-file "fileb://$work_dir/function.zip" --query 'LastUpdateStatus' --output text
  aws lambda wait function-updated --function-name "$function_name"
elif grep -q ResourceNotFoundException "$work_dir/function-error"; then
  jq -n --arg name "$function_name" \
    '{Variables:{TABLE_NAME:$name,
        ALLOWED_ORIGINS:"https://mmastrobuoni.github.io,https://mikemastrobuoni.com,https://www.mikemastrobuoni.com"}}' \
    > "$work_dir/environment.json"
  aws lambda create-function --function-name "$function_name" --runtime python3.13 \
    --role "$runtime_role" --handler handler.handler --timeout 8 --memory-size 128 \
    --environment "file://$work_dir/environment.json" --zip-file "fileb://$work_dir/function.zip" \
    --query 'State' --output text
  aws lambda wait function-active --function-name "$function_name"
else
  cat "$work_dir/function-error" >&2
  exit 1
fi

if ! api_url=$(aws lambda get-function-url-config --function-name "$function_name" \
    --query 'FunctionUrl' --output text 2>"$work_dir/url-error"); then
  if ! grep -q ResourceNotFoundException "$work_dir/url-error"; then
    cat "$work_dir/url-error" >&2
    exit 1
  fi
  api_url=$(aws lambda create-function-url-config --function-name "$function_name" \
    --auth-type NONE --query 'FunctionUrl' --output text)
fi

add_public_permission() {
  if ! aws lambda add-permission --function-name "$function_name" --principal '*' "$@" \
    --output text > /dev/null 2>"$work_dir/permission-error"; then
    if ! grep -q ResourceConflictException "$work_dir/permission-error"; then
      cat "$work_dir/permission-error" >&2
      exit 1
    fi
  fi
}

add_public_permission --statement-id FamiliarFacesUrl --action lambda:InvokeFunctionUrl --function-url-auth-type NONE
add_public_permission --statement-id FamiliarFacesUrlInvoke --action lambda:InvokeFunction --invoked-via-function-url

portrait_url="${api_url}api/portraits"
curl --fail --silent --show-error --retry 5 --retry-all-errors "$portrait_url" \
  | jq -e 'type == "array"' > /dev/null
printf 'export const apiUrl = endpoint => new URL(\x60api/\x24{endpoint}\x60, %s);\n' \
  "$(jq -n --arg url "$api_url" '$url')" > docs/config.js
