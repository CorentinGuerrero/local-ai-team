#!/bin/sh
# Démarrage du conteneur : l'installateur vidéo tourne sous un superviseur indépendant (timeout),
# qui le tue même s'il est bloqué dans un appel synchrone. À l'expiration ou en cas d'échec,
# le script sort avec un code non nul sans lancer le serveur.
limit="${LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT:-1500}"
grace="${LOCAL_AI_TEAM_VIDEO_SETUP_GRACE:-30}"
case "$limit" in ''|*[!0-9]*) limit=1500 ;; esac
case "$grace" in ''|*[!0-9]*) grace=30 ;; esac
# Normalise en décimal : un zéro initial serait lu comme de l'octal par le calcul.
while :; do case "$limit" in 0?*) limit="${limit#0}" ;; *) break ;; esac; done
while :; do case "$grace" in 0?*) grace="${grace#0}" ;; *) break ;; esac; done
[ "$limit" = 0 ] && limit=1500
dir="$(dirname "$0")"
setup="${LOCAL_AI_TEAM_VIDEO_SETUP_SCRIPT:-$dir/setup-video.mjs}"
server="${LOCAL_AI_TEAM_SERVER_SCRIPT:-$dir/../dist/apps/worker/server.js}"
total=$((limit + grace))
if [ -z "$LOCAL_AI_TEAM_START_NO_TIMEOUT" ] && command -v timeout >/dev/null 2>&1; then
  timeout -s KILL "$total" node "$setup" --auto
else
  # Superviseur portable (macOS sans coreutils) : node lance l'installateur dans son propre groupe
  # de processus et tue tout le groupe (uv, curl, FFmpeg compris) à l'échéance.
  node -e '
    const { spawn } = require("node:child_process");
    const c = spawn("node", [process.argv[1], "--auto"], { stdio: "inherit", detached: true });
    const t = setTimeout(() => { try { process.kill(-c.pid, "SIGKILL"); } catch { c.kill("SIGKILL"); } }, Number(process.argv[2]) * 1000);
    c.on("exit", (code, sig) => { clearTimeout(t); process.exit(sig ? 137 : code ?? 1); });
  ' "$setup" "$total"
fi
status=$?
if [ "$status" -ne 0 ]; then
  echo "Installation vidéo : échec ou délai dépassé (code $status), le serveur n'est pas lancé." >&2
  exit "$status"
fi
exec node "$server"
