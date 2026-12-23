FROM node:26-bookworm-slim

# Docker's own apt repo, not Debian's `docker.io`. Debian ships the Docker CLI
# without the Compose v2 plugin, and every ops script drives the stack through
# `docker compose …` — so backup.sh silently took its "DB container not running"
# branch and produced storage-only backups that exited 1 with a misleading
# reason. `docker-ce-cli` is also the right package here: the runner talks to
# the host's mounted socket and has no use for a second daemon.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg \
 && install -m 0755 -d /etc/apt/keyrings \
 && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
 && chmod a+r /etc/apt/keyrings/docker.asc \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
      > /etc/apt/sources.list.d/docker.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      awscli \
      bash \
      docker-buildx-plugin \
      docker-ce-cli \
      docker-compose-plugin \
      gpg \
      gzip \
      systemd \
      tar \
 && rm -rf /var/lib/apt/lists/*

# Fail the BUILD rather than every nightly backup if the plugin is ever missing:
# the runtime symptom is a misreported "DB container not running", which cost a
# stretch of storage-only backups before anyone noticed.
RUN docker compose version
# systemd is here for `journalctl` alone, which reads the host's journal for the SSH sign-ins
# (host-logins.mjs); nothing starts it. A build without it would read as "sign-ins not read" for ever.
RUN journalctl --version
# The disk prune's `docker builder prune` (container-actions.mjs): without buildx the CLI falls back
# to its legacy builder command, which it says is deprecated and will be removed. With it, the
# prune is buildx's on the host's own builder, the one deploy.sh builds with.
RUN docker buildx version

WORKDIR /app
COPY infra/ops-runner/ ./infra/ops-runner/

EXPOSE 4075
CMD ["node", "/app/infra/ops-runner/server.mjs"]
