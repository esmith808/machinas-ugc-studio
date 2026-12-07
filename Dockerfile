FROM oven/bun:1-debian

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    python3 \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY . .
RUN bun run setup

ENV STUDIO_PORT=7777
EXPOSE 7777
CMD ["bun", "run", "start"]
