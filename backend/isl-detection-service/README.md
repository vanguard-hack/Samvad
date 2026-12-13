# ISL detection service

Reads Indian Sign Language from camera frames and sends back text: 263 words, letters and digits.
MediaPipe and the models run on CPU. It has its own EC2 server; Samvad's main image doesn't include it.

Limits of the models, tuning and a from-scratch server setup: [DEPLOY_HANDOFF.md](DEPLOY_HANDOFF.md).

## Use it from the frontend

The Interpreter's deaf-patient camera already does
(`frontend/src/features/interpreter/sign-camera/use-sign-recognition.ts`). Turn it on with two
variables at build time (`frontend/.env.local`, or Railway service variables followed by a redeploy):

```
VITE_SIGN_SERVICE_URL=wss://<server>/ws
VITE_SIGN_SERVICE_TOKEN=<ISL_TOKEN from the server>
```

`VITE_*` values ship in the browser bundle, so the token keeps out casual use, not a determined visitor.

## API

`GET /health` (no token): `{"ok", "modes", "pair_checks", "active_sessions", "max_sessions"}`.

`WS /ws?token=<ISL_TOKEN>`. A wrong token, or a server with every session taken, refuses the
connection (browsers report close code 1006).

| Direction | Message |
|---|---|
| client → service | a camera frame: binary JPEG, 640×480, **not mirrored**, at most 1.5 MB. Send the next one after the answer |
| client → service | `{"cmd": "mode", "value": "words" \| "letters" \| "digits"}` |
| client → service | `{"cmd": "clear" \| "backspace" \| "space"}` |
| service → client | `{"type": "state", "mode", "modes", "text"}` on connect and after a command |
| service → client | `{"type": "result", "mode", "text", "hand", ...}` per frame, plus `words` and `recording` (words) or `guess` (letters, digits) |
| service → client | `{"type": "error", "error"}` for a frame it can't read |

`text` is everything recognised since the last `clear`. In words mode a sign is added once the hands
go down, if its confidence is at least `MIN_CONF`; `backspace` then removes the whole word.

## Deploy

A push to `main` that changes this folder rebuilds and restarts the service
(`.github/workflows/deploy-isl-detection.yml`). By hand, without the AWS CLI or SSH:

```bash
pip install boto3
python deploy/deploy_ec2.py --env-file path/to/backend/.env.local
```

Both deploy what is on GitHub, not local files. If the build fails the running version stays up, and
an unhealthy new version is rolled back. Settings such as `ISL_TOKEN` and `MAX_SESSIONS` live in
`/home/ubuntu/isl.env` on the server.

The server needs an IAM role with `AmazonSSMManagedInstanceCore`, and the deploying user needs
`ssm:SendCommand` on the instance and on the `AWS-RunShellScript` document.

## Check a running server

```bash
pip install websockets numpy opencv-python-headless
python smoke_check.py wss://<server>/ws <ISL_TOKEN>
```
