# The composite worker with FFmpeg, for Railway, Render or any container host.
# Composing needs no WHIP, so Debian's FFmpeg package is enough (xstack,
# overlay, tpad, drawtext, amix, libx264, AAC). Secrets come from the
# environment at run time, never from the image.
FROM node:22.23.5-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22.23.5-bookworm-slim
# FFmpeg, and a font for the name on each tile (drawtext finds it through fontconfig).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/* \
 && ffmpeg -hide_banner -filters | grep -q xstack
ENV NODE_ENV=production PORT=8080 RECORDINGS_DIR=/data/recordings
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json app.mjs compose.mjs server.mjs ./
RUN mkdir -p /data/recordings && chown node:node /data/recordings
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.mjs"]
