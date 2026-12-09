# The Cloud Run service: gcloud run deploy --source . builds this file, or
# docker build. Secrets come from the environment at run time (Secret
# Manager through --set-secrets), never from the image.

FROM node:22.23.5-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22.23.5-bookworm-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json app.mjs auth.mjs server.mjs store.mjs ./
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
