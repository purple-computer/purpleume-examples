# Build with the .NET 8 SDK, run on the ASP.NET Core runtime as the non-root
# user "app" that the image provides. Secrets come from the environment at run
# time, never from the image.
FROM mcr.microsoft.com/dotnet/sdk:8.0.428-bookworm-slim AS build
WORKDIR /src
COPY TokenEndpoint/TokenEndpoint.csproj TokenEndpoint/packages.lock.json TokenEndpoint/
RUN dotnet restore TokenEndpoint/TokenEndpoint.csproj --locked-mode
COPY TokenEndpoint/ TokenEndpoint/
RUN dotnet publish TokenEndpoint/TokenEndpoint.csproj -c Release --no-restore -o /out

FROM mcr.microsoft.com/dotnet/aspnet:8.0.34-bookworm-slim
WORKDIR /app
COPY --from=build /out .
ENV PORT=8080
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "TokenEndpoint.dll"]
