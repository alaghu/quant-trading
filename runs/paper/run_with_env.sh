#!/bin/zsh
set -euo pipefail
cd /Users/alaghu/quant-trading
set -a
[ -f .env ] && source .env
set +a
export PYTHONPATH=/Users/alaghu/quant-trading
exec "$@"
