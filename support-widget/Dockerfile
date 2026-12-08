# server.mjs: the widget, the agent console and the endpoints, for Render or
# any container host. Secrets come from the environment at run time, never
# from the image. One instance keeps the queue in memory; for more than one,
# set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.

FROM node:22.23.5-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22.23.5-bookworm-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json server.mjs ./
COPY api ./api
COPY lib ./lib
COPY public ./public
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.mjs"]
