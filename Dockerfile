FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/video \
    && /opt/video/bin/pip install --no-cache-dir 'yt-dlp[default]==2026.12.12' \
    && /opt/video/bin/yt-dlp --version && ffprobe -version
ENV PATH="/opt/video/bin:${PATH}" CLOUD=1 PORT=10000
WORKDIR /app
COPY server.js media.js ./
COPY public/core.js ./public/core.js
USER node
EXPOSE 10000
CMD ["node","server.js"]
