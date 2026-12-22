#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
export OUTPUT_NAME=${OUTPUT_NAME:-thailand}
export BBOX=${BBOX-97.3,5.6,105.7,20.5}
export MINZOOM=${MINZOOM-7}
export MAXZOOM=${MAXZOOM:-10}
exec bash "$ROOT/scripts/fetch-world.sh"
