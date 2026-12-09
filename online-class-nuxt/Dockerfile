# syntax=docker/dockerfile:1

# Builds the Nitro server for Node.js (the node-server preset).
FROM node:22.23.5-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

# .output holds the server and only the packages it uses.
FROM node:22.23.5-bookworm-slim
WORKDIR /app
COPY --from=build --chown=node:node /app/.output ./.output
# Secrets are not in the image: set PURPLEUME_API_SECRET and TEACHER_PASSCODE
# (and, for more than one instance, UPSTASH_REDIS_REST_URL and
# UPSTASH_REDIS_REST_TOKEN) in the environment of the container.
ENV NODE_ENV=production \
    PORT=8080
USER node
EXPOSE 8080
CMD ["node", ".output/server/index.mjs"]
