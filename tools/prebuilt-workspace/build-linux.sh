#!/usr/bin/env bash
set -euo pipefail
umask 022

tools="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source_dir="$(cd -- "${1:?Usage: build-linux.sh SOURCE_DIRECTORY OUTPUT_DIRECTORY REPOSITORY COMMIT}" && pwd)"
output="$(cd -- "${2:?Supply an existing empty output directory}" && pwd)"
APP_REPOSITORY="${3:?Supply the source repository}"
APP_COMMIT="${4:?Supply the source commit}"
[[ "$(uname -s)" == Linux ]]
[[ -z "$(ls -A "$output")" ]] || { echo "Output directory must be empty." >&2; exit 1; }

[[ "$APP_REPOSITORY" =~ ^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$ && "$APP_REPOSITORY" != .* && "$APP_REPOSITORY" != */.* ]]
[[ "$APP_COMMIT" =~ ^[0-9a-f]{40}$ ]]

work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
export HOME="$work/home" COMPOSER_HOME="$work/composer" npm_config_cache="$work/npm"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0
export TZ=UTC LC_ALL=C.UTF-8
mkdir "$HOME" "$work/application"
cd "$work/application"
[[ ! -e "$source_dir/.git" && ! -L "$source_dir/.git" ]]
cp -a "$source_dir/." .

sha256sum composer.lock package-lock.json > "$work/locks"
[[ ! -e .env && ! -L .env && ! -e database/database.sqlite && ! -L database/database.sqlite ]] || {
  echo "Runtime environment and seed database must be created from scratch." >&2
  exit 1
}
cat > .env <<ENV
APP_ENV=local
APP_DEBUG=false
APP_URL=http://localhost
APP_KEY=
DB_CONNECTION=sqlite
DB_DATABASE=$PWD/database/database.sqlite
SESSION_DRIVER=file
CACHE_STORE=file
QUEUE_CONNECTION=sync
MAIL_MAILER=log
ENV
touch database/database.sqlite

python3 "$tools/prepare-application.py"
php artisan migrate:status --no-interaction --no-ansi
sha256sum --check "$work/locks"

# Keep complete audit results as CI evidence. Available advisories never change the lockfiles.
composer_status=0
npm_status=0
composer audit --locked --format=json > "$output/composer-audit.json" || composer_status=$?
npm audit --json > "$output/npm-audit.json" || npm_status=$?
printf '{"composer":%d,"npm":%d}\n' "$composer_status" "$npm_status" > "$output/audit-status.json"

php -r 'echo json_encode(["php" => PHP_VERSION, "extensions" => array_values(array_unique(array_map("strtolower", get_loaded_extensions()))), "icu" => INTL_ICU_VERSION, "sqlite" => SQLite3::version()["versionString"]]);' > "$work/php.json"
platform="$(python3 - "$work/php.json" "$(node --version)" "$(npm --version)" "$(composer --version --no-ansi 2>/dev/null)" "$(uname -m)" <<'PY'
import json
import sys
platform = json.load(open(sys.argv[1]))
platform["extensions"].sort()
platform.update(zip(("node", "npm", "composer", "architecture"), sys.argv[2:]))
print(json.dumps(platform))
PY
)"
python3 "$tools/pack-linux.py" "$PWD" "$output" "$APP_REPOSITORY" "$APP_COMMIT" "$platform"
