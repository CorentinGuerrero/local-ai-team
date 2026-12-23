FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/missions/package.json packages/missions/
COPY apps/worker/package.json apps/worker/
COPY packages/contracts/package.json packages/contracts/
COPY packages/database/package.json packages/database/
RUN npm ci
COPY tsconfig.json ./
COPY scripts/copy-assets.mjs scripts/
COPY apps apps
COPY packages packages
RUN npm run build

# Local AI Team en mode serveur (Coolify ou tout hôte Docker). Voir docs/installation.md, « Déployer avec Coolify ».
FROM node:22-bookworm-slim

# git, tar et GitHub CLI (dépôt apt officiel de GitHub).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git tar gnupg ffmpeg \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/*

# uv installe Python 3.12 et les dépendances du moteur vidéo (dans /data, au démarrage).
COPY --from=ghcr.io/astral-sh/uv:0.5.11 /uv /usr/local/bin/uv

# CLI des agents. Retire celles que tu n'utilises pas pour alléger l'image.
ARG AGENT_CLIS="@anthropic-ai/claude-code @openai/codex"
RUN npm install -g $AGENT_CLIS && npm cache clean --force

# Git s'authentifie auprès de github.com avec GH_TOKEN, y compris pour cloner un dépôt privé.
RUN git config --system credential.https://github.com.helper '!gh auth git-credential'

WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/missions/package.json packages/missions/
COPY apps/worker/package.json apps/worker/
COPY packages/contracts/package.json packages/contracts/
COPY packages/database/package.json packages/database/
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/dist dist

# /data : base, mémoire et copies Git. /repos : dépôts de travail. /home/node : connexions des CLI (~/.codex…).
RUN mkdir -p /data /repos && chown -R node:node /data /repos /home/node
USER node

ENV NODE_ENV=production \
    LOCAL_AI_TEAM_MODE=server \
    LOCAL_AI_TEAM_HOST=0.0.0.0 \
    LOCAL_AI_TEAM_DATA_DIR=/data \
    LOCAL_AI_TEAM_KEEP_AWAKE=off \
    DISABLE_AUTOUPDATER=1 \
    LOCAL_AI_TEAM_VIDEO_AUTOINSTALL=1 \
    PORT=4317
EXPOSE 4317

# Le premier démarrage télécharge le moteur vidéo avant d'écouter : la période de grâce est longue.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30m \
  CMD node -e "fetch('http://127.0.0.1:4317/api/session').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

# Le moteur vidéo s'installe dans /data avant le service, puis est conservé. Un échec arrête le conteneur
# (code non nul) : le déploiement n'est jamais déclaré sain sans moteur.
CMD ["sh", "scripts/start.sh"]
