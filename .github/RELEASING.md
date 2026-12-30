# Publier une version

Réservé au mainteneur. Rien ici n’est automatique : la CI ne crée ni tag ni release.

1. Vérifie que `main` est vert et à jour en local.
2. Dans `CHANGELOG.md`, remplace « non publiée » par la date du jour. Vérifie que `package.json` porte la même version, puis fais passer ce changement par une PR.
3. Essaie une installation neuve, depuis un autre dossier : `git clone`, `npm ci`, `npm run doctor`, `npm start`, puis la première mission du README.
4. Essaie la mise à jour sur une copie de tes données : `npm run db:snapshot`, puis `LOCAL_AI_TEAM_DATA_DIR=<copie> PORT=4400 npm start`.
5. Crée le tag et un brouillon de release, relis-le, puis publie-le depuis GitHub :

   ```sh
   version=$(node -p "require('./package.json').version")
   awk -v v="## $version " 'index($0, v) == 1 { keep = 1; next } /^## / { keep = 0 } keep' CHANGELOG.md > /tmp/notes.md
   git tag -a "v$version" -m "Local AI Team $version" && git push origin "v$version"
   gh release create "v$version" --draft --title "Local AI Team $version" --notes-file /tmp/notes.md
   ```
