"""Deploy the ISL detection service to EC2 without the AWS CLI or SSH.

    pip install boto3
    python deploy_ec2.py --env-file path/to/backend/.env.local --check   # test access only
    python deploy_ec2.py --env-file path/to/backend/.env.local           # deploy

Uses AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY from --env-file, or from the environment when
--env-file is left out. It deploys what is on GitHub, so push your changes first.

The server pulls the branch, builds only backend/isl-detection-service, swaps the container and
checks that /health lists every mode. A failed build leaves the running version alone; a failed health check rolls back.
"""

import argparse
import os
import re
import shlex
import sys
import time

import boto3
from botocore.exceptions import BotoCoreError, ClientError

REGION = "ap-south-1"
INSTANCE_ID = "i-027857c7471ede9b5"
REPO = "https://github.com/vanguard-hack/Samvad"
BRANCH = "main"
TIMEOUT_S = 1800  # a build that reinstalls PyTorch takes several minutes

REMOTE_SCRIPT = r"""
set -euo pipefail
export HOME=/root
IMAGE=isl-live
NAME=isl
LOG=/var/log/samvad-deploy.log
# Settings that stay on the server: ISL_TOKEN (the access token), MAX_SESSIONS, ...
ENV_FILE=/home/ubuntu/isl.env

exec 9>/var/lock/samvad-deploy.lock
[ -s "$ENV_FILE" ] || { echo "$ENV_FILE is missing; it must set ISL_TOKEN."; exit 1; }
flock -n 9 || { echo "Another deploy is already running."; exit 1; }

if [ ! -d /opt/samvad/.git ]; then
  git clone --quiet --depth 1 --branch "$BRANCH" "$REPO" /opt/samvad
fi
cd /opt/samvad
git fetch --quiet --depth 1 "$REPO" "$BRANCH"
git checkout --quiet --force --detach FETCH_HEAD
echo "Commit: $(git log -1 --format='%h %s')"

cd backend/isl-detection-service
echo "Building..."
if ! docker build -t "$IMAGE:candidate" . >"$LOG" 2>&1; then
  tail -n 40 "$LOG"
  echo "Build failed. The running version was not touched."
  exit 1
fi

start() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker run -d --name "$NAME" --restart unless-stopped \
    -p 127.0.0.1:8000:8000 --env-file "$ENV_FILE" "$1" >/dev/null
}
healthy() {
  for _ in $(seq 1 30); do
    r=$(curl -fsS -m 3 http://127.0.0.1:8000/health) \
      && [[ $r == *'"words","letters","digits"'* ]] && echo "$r" && return 0
    sleep 2
  done
  return 1
}

if docker image inspect "$IMAGE:latest" >/dev/null 2>&1; then
  docker tag "$IMAGE:latest" "$IMAGE:previous"
fi

echo "Restarting..."
if start "$IMAGE:candidate" && healthy 2>/dev/null; then
  docker tag "$IMAGE:candidate" "$IMAGE:latest"
  echo
  echo "Deployed."
  exit 0
fi

docker logs --tail 40 "$NAME" 2>&1 || true
if docker image inspect "$IMAGE:previous" >/dev/null 2>&1; then
  echo "Health check failed. Rolling back."
  start "$IMAGE:previous"
  if healthy 2>/dev/null; then echo; echo "Rolled back."; else echo "Rollback is not healthy either."; fi
else
  echo "Health check failed, and there is no previous version to roll back to."
fi
exit 1
"""


def load_credentials(env_file):
    names = ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN")
    if not env_file:
        values = {n: os.environ.get(n) for n in names}
    else:
        values = {}
        with open(env_file, encoding="utf-8-sig") as f:
            for line in f:
                m = re.match(r"\s*(?:export\s+)?(\w+)\s*=\s*(.*)", line)
                if m and m[1] in names:
                    values[m[1]] = m[2].strip().strip("\"'")
    if not values.get(names[0]) or not values.get(names[1]):
        sys.exit(f"AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY not found in {env_file or 'the environment'}.")
    return values


def check_server(ssm, instance_id):
    info = ssm.describe_instance_information()["InstanceInformationList"]
    status = next((i["PingStatus"] for i in info if i["InstanceId"] == instance_id), None)
    if status != "Online":
        sys.exit(
            f"{instance_id} is not reachable through SSM (status: {status or 'not registered'}).\n"
            "Check that it is running and has an IAM role with AmazonSSMManagedInstanceCore attached."
        )
    print(f"{instance_id} is online in SSM.")


def deploy(ssm, instance_id, branch):
    script = f"REPO={shlex.quote(REPO)}\nBRANCH={shlex.quote(branch)}\n{REMOTE_SCRIPT}"
    command_id = ssm.send_command(
        InstanceIds=[instance_id],
        DocumentName="AWS-RunShellScript",
        Comment=f"Deploy isl-detection-service ({branch})",
        Parameters={"commands": ["bash -c " + shlex.quote(script)], "executionTimeout": [str(TIMEOUT_S)]},
    )["Command"]["CommandId"]
    print(f"Deploying branch {branch} (command {command_id}). This can take several minutes.")

    deadline = time.time() + TIMEOUT_S + 60
    while time.time() < deadline:
        time.sleep(5)
        try:
            result = ssm.get_command_invocation(CommandId=command_id, InstanceId=instance_id)
        except ssm.exceptions.InvocationDoesNotExist:
            continue  # not registered yet
        if result["Status"] in ("Pending", "InProgress", "Delayed", "Cancelling"):
            continue
        print(result["StandardOutputContent"].strip())
        if result["Status"] != "Success":
            print(result["StandardErrorContent"].strip(), file=sys.stderr)
            sys.exit(f"Deploy failed ({result['Status']}).")
        return
    sys.exit("Timed out waiting for the deploy.")


def main():
    p = argparse.ArgumentParser(description="Deploy isl-detection-service to EC2 through SSM.")
    p.add_argument("--env-file", help="file with the AWS keys (default: environment variables)")
    p.add_argument("--branch", default=BRANCH)
    p.add_argument("--instance-id", default=INSTANCE_ID)
    p.add_argument("--region", default=REGION)
    p.add_argument("--check", action="store_true", help="only test access, do not deploy")
    args = p.parse_args()

    creds = load_credentials(args.env_file)
    session = boto3.Session(
        aws_access_key_id=creds["AWS_ACCESS_KEY_ID"],
        aws_secret_access_key=creds["AWS_SECRET_ACCESS_KEY"],
        aws_session_token=creds.get("AWS_SESSION_TOKEN") or None,
        region_name=args.region,
    )
    try:
        arn = session.client("sts").get_caller_identity()["Arn"]
        # Workflow logs are public on a public repository, so leave the account and user out there.
        print("Signed in to AWS." if os.environ.get("GITHUB_ACTIONS") else f"Signed in as {arn}")
        ssm = session.client("ssm")
        check_server(ssm, args.instance_id)
        if not args.check:
            deploy(ssm, args.instance_id, args.branch)
    except (BotoCoreError, ClientError) as e:
        sys.exit("AWS error: " + re.sub(r"arn:aws:\S+|\b\d{12}\b", "[hidden]", str(e)))


if __name__ == "__main__":
    main()
