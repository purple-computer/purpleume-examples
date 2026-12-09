# For Render, Railway or any container host. Secrets come from the
# environment at run time, never from the image.
FROM oven/bun:1.4.5-slim AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY tsconfig.json server.ts session.ts webhooks.ts call.ts index.html ./
# One executable with Bun, the server and the bundled page in it.
RUN bun run build

FROM oven/bun:1.4.5-distroless
ENV PORT=8080 NODE_ENV=production
WORKDIR /app
COPY --from=build /app/call-server /app/call-server
# The nonroot user of the distroless image.
USER 65532
EXPOSE 8080
ENTRYPOINT ["/app/call-server"]
