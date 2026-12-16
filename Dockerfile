# Local AI Team en mode serveur (Coolify ou tout hôte Docker). Voir README, « Déployer avec Coolify ».
FROM node:22-bookworm-slim

# git, tar et GitHub CLI (dépôt apt officiel de GitHub).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git tar gnupg \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/*

# CLI des agents. Retire celles que tu n'utilises pas pour alléger l'image.
ARG AGENT_CLIS="@anthropic-ai/claude-code @openai/codex"
RUN npm install -g $AGENT_CLIS && npm cache clean --force

# Git s'authentifie auprès de github.com avec GH_TOKEN, y compris pour cloner un dépôt privé.
RUN git config --system credential.https://github.com.helper '!gh auth git-credential'

WORKDIR /app

# Moteur vidéo : FFmpeg (avec libx264), uv, Python 3.12, voix et police sont installés dans l'image.
# Il reste hors de /data : un volume masquerait le contenu de l'image et garderait une ancienne version.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.9.5 /uv /usr/local/bin/uv
ENV LOCAL_AI_TEAM_VIDEO_ENGINE=/opt/video-engine
# Seuls ces fichiers sont copiés avant l'installation, pour la garder en cache entre deux déploiements.
COPY scripts/setup-video.mjs scripts/
COPY communication/video/speech.py communication/video/voices.json communication/video/
# PyTorch sans CUDA, bytecode compilé au build (l'utilisateur node ne peut pas écrire dans le moteur).
RUN UV_TORCH_BACKEND=cpu UV_PYTHON_PREFERENCE=only-managed UV_COMPILE_BYTECODE=1 UV_NO_CACHE=1 \
    node scripts/setup-video.mjs \
 && chmod -R a+rX /opt/video-engine

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .

# /data : base, mémoire et copies Git. /repos : dépôts de travail. /home/node : connexions des CLI (~/.codex…).
RUN mkdir -p /data /repos && chown -R node:node /data /repos /home/node
USER node

ENV NODE_ENV=production \
    LOCAL_AI_TEAM_MODE=server \
    LOCAL_AI_TEAM_HOST=0.0.0.0 \
    LOCAL_AI_TEAM_DATA_DIR=/data \
    LOCAL_AI_TEAM_KEEP_AWAKE=off \
    DISABLE_AUTOUPDATER=1 \
    PORT=4317
EXPOSE 4317

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:4317/api/session').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

CMD ["node", "server.mjs"]
