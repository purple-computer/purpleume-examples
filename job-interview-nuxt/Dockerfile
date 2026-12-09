# syntax=docker/dockerfile:1

# The Nuxt app: builds the Nitro server for Node.js (the node-server preset),
# for Render or any container host. The recorder has its own in recorder/.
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
# Secrets are not in the image: set PURPLEUME_API_SECRET, INTERVIEWER_PASSCODE,
# RECORDER_SECRET and the others of .env.example in the container's environment.
ENV NODE_ENV=production \
    PORT=8080
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", ".output/server/index.mjs"]
