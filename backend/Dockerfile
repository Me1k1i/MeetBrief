FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY Directory.Build.props MeetBrief.slnx ./
COPY MeetBrief.Core/*.csproj MeetBrief.Core/
COPY MeetBrief.Api/*.csproj MeetBrief.Api/
COPY MeetBrief.Worker/*.csproj MeetBrief.Worker/
RUN dotnet restore MeetBrief.slnx
COPY MeetBrief.Core/ MeetBrief.Core/
RUN dotnet build MeetBrief.Core -c Release --no-restore

FROM build AS publish-api
COPY MeetBrief.Api/ MeetBrief.Api/
COPY MeetBrief.Worker/Prompts/ MeetBrief.Worker/Prompts/
RUN dotnet publish MeetBrief.Api -c Release --no-restore --no-dependencies -o /api

FROM build AS publish-worker
COPY MeetBrief.Worker/ MeetBrief.Worker/
RUN dotnet publish MeetBrief.Worker -c Release --no-restore --no-dependencies -o /worker

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS api
WORKDIR /app
RUN mkdir -p /home/app/.aspnet/DataProtection-Keys /run/provider && chown -R app:app /home/app/.aspnet /run/provider
COPY --from=publish-api /api/ .
USER app
ENTRYPOINT ["dotnet", "MeetBrief.Api.dll"]

FROM mcr.microsoft.com/dotnet/aspnet:10.0 AS worker
WORKDIR /app
RUN mkdir -p /run/provider && chown app:app /run/provider
COPY --from=publish-worker /worker/ .
USER app
ENTRYPOINT ["dotnet", "MeetBrief.Worker.dll"]
