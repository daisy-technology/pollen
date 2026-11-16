#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
export OUTPUT_NAME=${OUTPUT_NAME:-region}
export BBOX=${BBOX-100.30,13.45,100.95,14.05}
export MINZOOM=${MINZOOM-7}
export MAXZOOM=${MAXZOOM:-15}
exec bash "$ROOT/scripts/fetch-world.sh"
