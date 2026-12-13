# ISL live-to-text: deployment guide (EC2)

One Docker container. The browser sends webcam frames (JPEG) over a WebSocket; the server runs MediaPipe and the
three models (words / letters / digits) on CPU and sends back text. No GPU needed.

## 0. What is in this folder
| Path | What |
|---|---|
| `server.py`, `engine.py` | FastAPI server and the recognition logic |
| `static/index.html` | the web page (camera + text output) |
| `isl_model.py`, `ohgcn/`, `letters.py`, `pairs.py` | model code |
| `data/include_slgcn_weights.pt` (+ `slgcn_config.yaml`, `train_include.csv`) | WORDS model (263 INCLUDE words, OpenHands SL-GCN, Apache-2.0) |
| `data/letters_model.pt`, `letters_classes.json` | LETTERS model |
| `data/digits_model.pt`, `digits_classes.json` | DIGITS model |
| `data/pair_models.pt` | OpenCV look-alike check (D/P, M/N, E/J, O/Q) |
| `Dockerfile`, `requirements-server.txt` | build files |
| `smoke_check.py` | quick check against a running server |

Check `GET /health` after start: `modes` must list `words, letters, digits`, and `pair_checks` should list 4 pairs.
If letters/digits are missing, the `data/*.pt` files for them were not included in the zip.

## 1. EC2 instance
- Ubuntu 22.04 or 24.04, x86_64. Start with **c6i.xlarge (4 vCPU, 8 GB)** for 1-3 simultaneous users
  (t3.large works for a demo for 1 user). Disk 30 GB.
- Rule of thumb: about **1 vCPU per simultaneous user**. Keep `MAX_SESSIONS` at or below (vCPUs - 1).
- Attach an **Elastic IP**.
- Security group: SSH (22) from your IP only; HTTP 80 and HTTPS 443 from anywhere (or from your users' IPs).
  Do NOT open port 8000 publicly.

## 2. Install Docker
```bash
sudo apt-get update && sudo apt-get install -y docker.io unzip
sudo usermod -aG docker $USER && newgrp docker
```

## 3. Upload and build
From the developer's laptop:
```bash
scp isl-deploy-final.zip ubuntu@<ELASTIC_IP>:~
```
On the server:
```bash
unzip -o isl-deploy-final.zip -d isl-deploy && cd isl-deploy
docker build -t isl-live .          # first build takes several minutes
```

## 4. Run
Pick a secret so strangers cannot use your CPU: `openssl rand -hex 16`
```bash
docker run -d --name isl --restart unless-stopped \
  -p 127.0.0.1:8000:8000 \
  -e ISL_TOKEN=<your-secret> -e MAX_SESSIONS=3 \
  isl-live
curl -s http://localhost:8000/health
docker logs isl | tail
```

## 5. HTTPS (REQUIRED: browsers only allow the webcam on HTTPS)
You need a domain name. Create a DNS `A` record (for example `isl.example.com`) pointing to the Elastic IP, then:
```bash
cat > Caddyfile << 'EOT'
isl.example.com {
    reverse_proxy localhost:8000
}
EOT
docker run -d --name caddy --restart unless-stopped --network host \
  -v $PWD/Caddyfile:/etc/caddy/Caddyfile -v caddy_data:/data caddy:2
```
Caddy fetches and renews the certificate by itself. Open `https://isl.example.com/?token=<your-secret>`, allow the camera.
(WebSockets work through Caddy without extra settings. If you prefer an ALB with an ACM certificate instead:
target group = instance port 8000, idle timeout 120 s, and put the container on `0.0.0.0:8000`.)

No domain yet? Test through an SSH tunnel; `localhost` counts as secure for the camera:
`ssh -L 8000:localhost:8000 ubuntu@<ELASTIC_IP>` then open `http://localhost:8000/?token=<your-secret>`.

## 6. Smoke test (optional)
```bash
pip install websockets numpy opencv-python-headless
python smoke_check.py wss://isl.example.com/ws <your-secret>
```

## 7. Tuning (environment variables on `docker run -e ...`)
| Variable | Default | Meaning |
|---|---|---|
| `MAX_SESSIONS` | 2 | simultaneous users; extra connections are refused (page retries) |
| `ISL_TOKEN` | empty | shared secret; page URL needs `?token=` |
| `COMPLEXITY` | 1 | MediaPipe Holistic model complexity for WORDS (0 faster, 2 more accurate/slower) |
| `MIN_FRAMES` / `END_GAP` / `MAX_FRAMES` | 8 / 5 / 100 | word segmentation, counted in frames at the server's frame rate |
| `HOLD` | 5 | frames a letter must stay steady before it is typed |
| `LETTER_CONF` | 0.70 | confidence needed to type a letter |
The page shows the achieved frames per second. If it is under about 8, use a bigger instance, `COMPLEXITY=0`,
or fewer `MAX_SESSIONS`.

## 8. Operations
- Logs: `docker logs -f isl`. Restart: `docker restart isl`. Update: rebuild and re-run the container.
- Health: `GET /health` (also usable as the load balancer health check).
- Model files are loaded read-only with `torch.load(weights_only=True)`; no code is executed from them.

## 9. Known limits (be honest with users)
- **Words** use the pretrained INCLUDE model: roughly 76-81% in a small 21-clip single-clip test, and untested live.
  Signs must be made one at a time: hands up, sign, hands down. Server frame rate (about 8-15 fps) is lower than the
  30 fps the model saw in training, so word accuracy can differ from local; measure it with real users.
- **Letters and digits** were trained on ONE person's captures (the developer) with a webcam. They work best for that
  person and similar setups; other people will see lower accuracy until more people are captured.
  The developer's last live per-frame test on letters was about 71%; weak ones were D, F, H, M, R, Y, Q.
- This service has no user accounts or storage: frames are processed in memory and not saved.
