#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
repo="jd-parra/networking-asilo"
if ! gh api user --jq .login >/dev/null 2>&1; then
  gh auth login --hostname github.com --git-protocol https --web
fi
if [[ "$(gh api user --jq .login)" != jd-parra ]]; then
  echo 'Activa la cuenta correcta con gh auth switch -u jd-parra.' >&2
  exit 1
fi

if [[ ! -f package-lock.json ]]; then
  npm install --no-audit --no-fund
else
  npm ci --no-audit --no-fund
fi
npm test
npx --no-install wrangler deploy --dry-run
if ! git ls-files --error-unmatch package-lock.json >/dev/null 2>&1; then
  git add -- package-lock.json
  git commit --only -m 'Lock deployment dependencies' -- package-lock.json
fi
if [[ -n "$(git status --porcelain)" || "$(git branch --show-current)" != main ]]; then
  echo 'Publica desde main con los cambios guardados en un commit.' >&2
  exit 1
fi

if ! git remote get-url origin >/dev/null 2>&1; then
  if gh repo view "$repo" --json visibility >/dev/null 2>&1; then
    git remote add origin "https://github.com/$repo.git"
  else
    gh repo create "$repo" --private --source=. --remote=origin
  fi
fi
remote="$(git remote get-url --push origin)"
case "$remote" in
  "https://github.com/$repo"|"https://github.com/$repo.git"|"git@github.com:$repo.git") ;;
  *) echo 'El destino de Git es diferente al repositorio esperado.' >&2; exit 1 ;;
esac
[[ "$(gh repo view "$repo" --json visibility --jq .visibility)" == PRIVATE ]] || {
  echo 'El repositorio debe ser privado.' >&2; exit 1;
}
git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push -u origin main

umask 077
if [[ ! -s .env.admin ]]; then
  password="$(openssl rand -hex 16)"
  printf 'ADMIN_PASSWORD=%s\n' "$password" > .env.admin
fi
if ! npx --no-install wrangler whoami 2>&1 | grep -qi 'logged in to'; then
  npx --no-install wrangler login
fi
npx --no-install wrangler deploy --secrets-file .env.admin
echo 'Abre la URL publicada con /monitor.html al final. El usuario es admin.'
echo 'Para copiar la clave en macOS ejecuta cut -d= -f2 .env.admin | tr -d "\n" | pbcopy'
