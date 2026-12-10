# Builds the web page and the server into one image. The server serves both.
FROM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npx ng build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS api
WORKDIR /src
COPY api/ api/
RUN dotnet publish api/FlashcardsApi.csproj --configuration Release --output /out

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=api /out ./
COPY --from=web /web/dist/web/browser ./wwwroot
# The base image listens on 8080 and provides this unprivileged user.
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "FlashcardsApi.dll"]
