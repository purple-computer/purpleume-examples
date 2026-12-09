# For Render, Railway or any container host. Secrets come from the
# environment at run time, never from the image.
FROM denoland/deno:2.9.8 AS build
WORKDIR /app
COPY deno.json deno.lock main.ts handle.ts pipeline.ts ./
# Type-checks the code and caches it with @purpleume/server from npm.
RUN deno cache --frozen main.ts && mkdir data

FROM denoland/deno:distroless-2.9.8
ENV PORT=8080
WORKDIR /app
COPY --from=build --chown=65532:65532 /deno-dir /deno-dir
COPY --from=build /app /app
# Deno KV's file. Mount a volume here to keep it across deploys.
COPY --from=build --chown=65532:65532 /app/data /app/data
# The nonroot user of the distroless image.
USER 65532
EXPOSE 8080
# The same permissions as `deno task start`.
CMD ["run", "--allow-net=0.0.0.0,api.purpleume.com,hooks.slack.com,chat.googleapis.com", "--allow-env=PURPLEUME_WEBHOOK_SECRET,PURPLEUME_API_SECRET,TEAM_CHAT_WEBHOOK_URL,KV_PATH,PORT", "--allow-read=data", "--allow-write=data", "main.ts"]
