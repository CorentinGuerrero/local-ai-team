#!/bin/sh
# Démarrage du conteneur : l'installateur vidéo tourne sous un superviseur indépendant (timeout),
# qui le tue même s'il est bloqué dans un appel synchrone. À l'expiration ou en cas d'échec,
# le script sort avec un code non nul sans lancer le serveur.
limit="${LOCAL_AI_TEAM_VIDEO_SETUP_TIMEOUT:-1500}"
grace="${LOCAL_AI_TEAM_VIDEO_SETUP_GRACE:-30}"
case "$limit" in ''|*[!0-9]*|0) limit=1500 ;; esac
case "$grace" in ''|*[!0-9]*) grace=30 ;; esac
dir="$(dirname "$0")"
setup="${LOCAL_AI_TEAM_VIDEO_SETUP_SCRIPT:-$dir/setup-video.mjs}"
server="${LOCAL_AI_TEAM_SERVER_SCRIPT:-$dir/../server.mjs}"
timeout -s KILL "$((limit + grace))" node "$setup" --auto
status=$?
if [ "$status" -ne 0 ]; then
  echo "Installation vidéo : échec ou délai dépassé (code $status), le serveur n'est pas lancé." >&2
  exit "$status"
fi
exec node "$server"
