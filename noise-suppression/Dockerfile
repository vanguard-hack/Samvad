# Noise Suppression API (DeepFilterNet3) - ONE image for AWS EC2 and NVIDIA Jetson.
#
#   docker build -t noise-suppression .
#   docker run -p 8000:8000 noise-suppression
#
# Runs on CPU only (x86_64 or ARM64), so the GPU stays free for speech-to-text.
# Build on an ARM machine (Jetson, Apple Silicon Mac, AWS Graviton) for Jetson, on x86_64 for
# Intel/AMD servers, or pick explicitly with: docker build --platform linux/arm64 ... / linux/amd64

# ---------------------------------------------------------------- stage 1: build the engine (Rust)
# Debian 11 (glibc 2.31) so the library also runs on Jetson's Ubuntu 20.04 / 22.04.
FROM rust:1.85-bullseye AS engine

# Exact DeepFilterNet source version (github.com/Rikorose/DeepFilterNet)
ARG DF_COMMIT=7b14b895fe7fc42cab72b4a4c1e49c982bd6404b

RUN git init /src && cd /src \
    && git remote add origin https://github.com/Rikorose/DeepFilterNet \
    && git fetch --depth 1 origin ${DF_COMMIT} \
    && git checkout FETCH_HEAD
WORKDIR /src
# Pinned dependency versions known to build and work
COPY engine/Cargo.lock Cargo.lock
RUN cargo build --release --locked -p deep_filter --lib --features capi \
    && mkdir -p /out \
    && cp target/release/libdf.so /out/ \
    && cp models/DeepFilterNet3_onnx.tar.gz /out/ \
    && strip /out/libdf.so

# ---------------------------------------------------------------- stage 2: the API service
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    DF_LIB=/opt/deepfilter/libdf.so \
    DF_ONNX_MODEL=/opt/deepfilter/DeepFilterNet3_onnx.tar.gz \
    PORT=8000 \
    WORKERS=1

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /srv
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY --from=engine /out/ /opt/deepfilter/
COPY app/ app/

RUN useradd --create-home --uid 1000 appuser
USER appuser

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD python -c "import os,urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ[\"PORT\"]}/health', timeout=5)" || exit 1

CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --workers ${WORKERS}"]
