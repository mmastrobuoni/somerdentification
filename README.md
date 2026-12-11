# Familiar Faces of Somerville

An interactive guide to Ellen Rounseville’s 1991 City Hall mural. Visitors tap a face or mark a figure upstairs to suggest a name. The public site displays names after organizer review.

## Hosting and review

- GitHub Pages serves `main:/docs`. The site uses relative asset URLs so it can run under a project path.
- The API runs in the `familiar-faces-somerville` AWS Lambda function in Ohio (us-east-2). It stores submissions and approved names in the separate DynamoDB table of the same name.
- Open **Organizer review** from the site footer. The organizer key is in AWS Systems Manager Parameter Store in Ohio at `/familiar-faces/organizer-key`. The Lambda configuration contains a hash of the key.
- The public API returns only approved names and portrait IDs. Notes and optional contact emails stay in the private review queue.

The Lambda source is `backend/handler.py` (Python 3.13, handler `handler.handler`). `docs/config.js` points the public site to its deployed API.
