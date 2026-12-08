FROM oven/bun:1 AS bun
FROM python:3.11-slim-bookworm

COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
RUN ln -s /usr/local/bin/bun /usr/local/bin/bunx \
 && apt-get update \
 && apt-get install -y --no-install-recommends chromium ffmpeg nodejs curl fonts-liberation fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/*

# The CPU wheel keeps CUDA libraries out of local Linux deployments.
RUN pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cpu torch==2.7.1 \
 && pip install --no-cache-dir openai-whisper==20250625 yt-dlp
WORKDIR /opt/studio-browser
RUN bun add --exact playwright-core@1.54.2
ENV NODE_PATH=/opt/studio-browser/node_modules CHROME_PATH=/usr/bin/chromium

WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY apps/studio/package.json apps/studio/bun.lock ./apps/studio/
RUN cd apps/studio && bun install --frozen-lockfile
COPY . .
RUN bun run build

ENV STUDIO_BIND_HOSTNAME=0.0.0.0 STUDIO_PORT=7777 PYTHONUNBUFFERED=1
EXPOSE 7777
CMD ["bun", "run", "start"]
