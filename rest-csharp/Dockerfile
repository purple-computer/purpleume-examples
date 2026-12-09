# Build with the .NET 8 SDK, run on the ASP.NET Core runtime as the non-root
# user "app" that the image provides. Secrets are not in the image: set
# PURPLEUME_API_SECRET and RECRUITER_PASSCODE in the container's environment.
FROM mcr.microsoft.com/dotnet/sdk:8.0.428-bookworm-slim AS build
WORKDIR /src
COPY InterviewRooms/InterviewRooms.csproj InterviewRooms/packages.lock.json InterviewRooms/
RUN dotnet restore InterviewRooms/InterviewRooms.csproj --locked-mode
COPY InterviewRooms/ InterviewRooms/
RUN dotnet publish InterviewRooms/InterviewRooms.csproj -c Release --no-restore -o /out

FROM mcr.microsoft.com/dotnet/aspnet:8.0.34-bookworm-slim
WORKDIR /app
COPY --from=build /out .
ENV PORT=8080
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "InterviewRooms.dll"]
