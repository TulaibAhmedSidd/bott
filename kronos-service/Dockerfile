# Kronos forecasting service — CPU only, suitable for a free Hugging Face Docker Space.
FROM python:3.11-slim

COPY --from=ghcr.io/astral-sh/uv:0.11 /uv /usr/local/bin/uv

# HF Spaces run the container as uid 1000
RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    PATH=/home/user/app/.venv/bin:$PATH \
    HF_HOME=/home/user/app/.hf_cache \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PYTHONUNBUFFERED=1 \
    KRONOS_MODEL=small \
    KRONOS_DEVICE=cpu \
    PORT=7860
WORKDIR /home/user/app

# Dependencies first (torch comes from the PyTorch CPU index pinned in uv.lock)
COPY --chown=user pyproject.toml uv.lock .python-version ./
RUN uv sync --frozen --no-install-project --python-preference only-system

COPY --chown=user kronos_model ./kronos_model
COPY --chown=user forecaster.py server.py backtest.py ./

# Bake the weights for the configured model into the image so cold starts don't download.
# Override with: docker build --build-arg KRONOS_MODEL=mini .
ARG KRONOS_MODEL=small
ENV KRONOS_MODEL=${KRONOS_MODEL}
RUN python -c "import forecaster; forecaster.load_model(); print('preloaded', forecaster.MODEL_NAME)"

EXPOSE 7860
CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-7860}"]
