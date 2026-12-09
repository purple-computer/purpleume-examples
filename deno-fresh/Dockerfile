# For Render, Railway or any container host. Secrets come from the
# environment at run time, never from the image.
FROM denoland/deno:2.9.8 AS build
WORKDIR /app
COPY deno.json deno.lock ./
RUN deno install --frozen
COPY . .
# Vite builds the island for the browser and the server bundle into _fresh/.
RUN deno task build && deno cache --frozen start.ts _fresh/server.js

FROM denoland/deno:distroless-2.9.8
ENV PORT=8080 NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=65532:65532 /deno-dir /deno-dir
COPY --from=build /app/deno.json /app/deno.lock /app/start.ts ./
COPY --from=build /app/_fresh ./_fresh
# The nonroot user of the distroless image.
USER 65532
EXPOSE 8080
CMD ["run", "--allow-net", "--allow-read=.", "--allow-env", "start.ts"]
