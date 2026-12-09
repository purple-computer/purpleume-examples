# For Render, Railway or any container host. Secrets come from the
# environment at run time, never from the image.
FROM denoland/deno:2.9.8 AS build
WORKDIR /app
COPY deno.json deno.lock main.ts token.ts session.ts ./
COPY public ./public
# Type-checks and caches the code, so the container starts without compiling.
RUN deno cache --frozen main.ts

FROM denoland/deno:distroless-2.9.8
ENV PORT=8080 TOKEN_MODE=local
WORKDIR /app
COPY --from=build --chown=65532:65532 /deno-dir /deno-dir
COPY --from=build /app /app
# The nonroot user of the distroless image.
USER 65532
EXPOSE 8080
# The same permissions as `deno task start`: the network for the port and the
# purpleUMe API only, four environment variables, and the page.
CMD ["run", "--allow-net=0.0.0.0,api.purpleume.com", "--allow-env=PURPLEUME_API_SECRET,ROOM_PASSCODE,TOKEN_MODE,PORT", "--allow-read=public", "main.ts"]
