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
npm run build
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
if ! vercel whoami >/dev/null 2>&1; then
  vercel login
fi
if [[ ! -f .vercel/project.json ]]; then
  vercel link --yes --project networking-asilo
fi
node -e 'const p=require("./.vercel/project.json"); if(p.projectName && p.projectName!=="networking-asilo") throw Error("Proyecto Vercel inesperado")'
variables="$(vercel env ls production --no-color 2>&1)" || { echo "$variables" >&2; exit 1; }
if ! grep -qw DATABASE_URL <<< "$variables"; then
  cat >&2 <<'EOF'
Falta DATABASE_URL de producción. Crea el proyecto en Supabase, abre
Project Settings → Database → Connection string → Session pooler (puerto 5432)
y súbela con:
  vercel env add DATABASE_URL production --sensitive
EOF
  exit 1
fi
if ! grep -qw GOOGLE_CLIENT_ID <<< "$variables"; then
  echo 'Aviso: falta GOOGLE_CLIENT_ID. El acceso con Google quedará oculto.' >&2
fi
if ! grep -qw ADMIN_PASSWORD <<< "$variables"; then
  if [[ ! -s .env.admin ]]; then
    password="$(openssl rand -hex 16)"
    printf 'ADMIN_PASSWORD=%s\n' "$password" > .env.admin
  fi
  cut -d= -f2 .env.admin | tr -d '\n' | vercel env add ADMIN_PASSWORD production --sensitive --yes
fi
variables="$(vercel env ls production --no-color 2>&1)"
if ! grep -qw DATABASE_URL <<< "$variables" || ! grep -qw ADMIN_PASSWORD <<< "$variables"; then
  echo 'Comprueba DATABASE_URL y ADMIN_PASSWORD en Vercel antes de publicar.' >&2
  exit 1
fi
vercel deploy --prod --yes
echo 'Abre el dominio estable de producción con /control al final. El usuario es admin.'
if [[ -s .env.admin ]]; then
  echo 'Para copiar la clave en macOS ejecuta cut -d= -f2 .env.admin | tr -d "\n" | pbcopy'
fi
