#!/usr/bin/env bash
set -euo pipefail

# Gymie's reviewed _playground/config.json calls this original Composer script.
composer run setup-demo --no-interaction
php artisan filament:assets --no-interaction
