# Build with the .NET 8 SDK, run on the ASP.NET Core runtime as the non-root
# user "app" that the image provides.
FROM mcr.microsoft.com/dotnet/sdk:8.0.428-bookworm-slim AS build
WORKDIR /src
COPY WebhookReceiver/WebhookReceiver.csproj WebhookReceiver/packages.lock.json WebhookReceiver/
RUN dotnet restore WebhookReceiver/WebhookReceiver.csproj --locked-mode
COPY WebhookReceiver/ WebhookReceiver/
RUN dotnet publish WebhookReceiver/WebhookReceiver.csproj -c Release --no-restore -o /out

FROM mcr.microsoft.com/dotnet/aspnet:8.0.34-bookworm-slim
WORKDIR /app
COPY --from=build /out .
# The SQLite file of received events. Mount a disk at /data to keep it across
# deploys. Secrets are not in the image: set PURPLEUME_WEBHOOK_SECRET (and
# PURPLEUME_API_SECRET) in the environment of the container.
RUN mkdir /data && chown "$APP_UID" /data
ENV PORT=8080 \
    EVENTS_DB=/data/events.db
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "WebhookReceiver.dll"]
