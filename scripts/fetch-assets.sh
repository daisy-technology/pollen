#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${ROOT_DIR}"

DATA_DIR="data"
ASSETS_DIR="${DATA_DIR}/assets"

FORCE="${FORCE:-0}"
LIMIT_BYTES=$((300 * 1024 * 1024)) # 300 MB

fail() {
  printf 'ข้อผิดพลาด: %s\n' "$*" >&2
  exit 1
}

# ตรวจสอบความสมบูรณ์ของ asset ที่มีอยู่
check_assets_complete() {
  [[ -f "${ASSETS_DIR}/README.md" ]] || return 1
  local sprite_files=(
    "${ASSETS_DIR}/sprites/v4/light.json"
    "${ASSETS_DIR}/sprites/v4/light.png"
    "${ASSETS_DIR}/sprites/v4/light@2x.json"
    "${ASSETS_DIR}/sprites/v4/light@2x.png"
  )
  for f in "${sprite_files[@]}"; do
    [[ -f "$f" ]] || return 1
  done

  local font_dirs=("Noto Sans Regular" "Noto Sans Medium" "Noto Sans Italic")
  for font in "${font_dirs[@]}"; do
    local dir="${ASSETS_DIR}/fonts/${font}"
    [[ -d "$dir" ]] || return 1
    [[ -f "${dir}/3584-3839.pbf" ]] || return 1
    local count
    count=$(find "$dir" -maxdepth 1 -name "*.pbf" -type f | wc -l)
    (( count == 256 )) || return 1
  done
  return 0
}

# ถ้า asset ครบถ้วนแล้วและไม่ได้บังคับ FORCE=1 ให้ข้าม
if [[ "${FORCE}" != "1" ]] && check_assets_complete; then
  printf 'มี asset ใต้ data/assets/ เรียบร้อยแล้ว (ใช้ FORCE=1 เพื่อดาวน์โหลดใหม่)\n'
  exit 0
fi

for cmd in curl awk find du date mktemp rm mv mkdir; do
  command -v "$cmd" >/dev/null 2>&1 || fail "ไม่พบคำสั่ง $cmd ในระบบ"
done

# ตรวจสอบพื้นที่ว่างบนดิสก์
if command -v df >/dev/null 2>&1; then
  AVAILABLE_KB=$(df -Pk "${DATA_DIR}" 2>/dev/null | awk 'END {print $4}')
  if [[ "${AVAILABLE_KB}" =~ ^[0-9]+$ ]]; then
    if (( AVAILABLE_KB < 1048576 )); then # น้อยกว่า 1 GB
      fail "พื้นที่ว่างบนดิสก์ไม่เพียงพอ (เหลือ ${AVAILABLE_KB} KB)"
    fi
  fi
fi

WORK=$(mktemp -d "${DATA_DIR}/.fetch-assets.XXXXXX")
cleanup() {
  case "${WORK}" in
    "${DATA_DIR}"/.fetch-assets.*) rm -rf -- "${WORK}" ;;
  esac
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

TARGET_ASSETS="${WORK}/assets"
mkdir -p "${TARGET_ASSETS}/sprites/v4"
mkdir -p "${TARGET_ASSETS}/fonts/Noto Sans Regular"
mkdir -p "${TARGET_ASSETS}/fonts/Noto Sans Medium"
mkdir -p "${TARGET_ASSETS}/fonts/Noto Sans Italic"

CURL_CONFIG="${WORK}/curl_config.txt"
> "${CURL_CONFIG}"

BASE_ASSETS_URL="https://protomaps.github.io/basemaps-assets"

# Sprites ที่ style ใช้ (4 ไฟล์)
for s in "light.json" "light.png" "light@2x.json" "light@2x.png"; do
  printf 'url = "%s/sprites/v4/%s"\noutput = "%s/sprites/v4/%s"\n' \
    "${BASE_ASSETS_URL}" "$s" "${TARGET_ASSETS}" "$s" >> "${CURL_CONFIG}"
done

# Fontstacks ที่ style ใช้ (3 fontstacks * 256 ranges = 768 ไฟล์)
FONTS=("Noto Sans Regular" "Noto Sans Medium" "Noto Sans Italic")
for font in "${FONTS[@]}"; do
  encoded_font="${font// /%20}"
  for i in $(seq 0 255); do
    start=$((i * 256))
    end=$((start + 255))
    printf 'url = "%s/fonts/%s/%d-%d.pbf"\noutput = "%s/fonts/%s/%d-%d.pbf"\n' \
      "${BASE_ASSETS_URL}" "${encoded_font}" "$start" "$end" "${TARGET_ASSETS}" "${font}" "$start" "$end" >> "${CURL_CONFIG}"
  done
done

printf 'กำลังดาวน์โหลดเฉพาะ fontstack และ sprite ที่ style ใช้งานจริง...\n'
curl --fail --silent --show-error -Z --parallel-max 32 --config "${CURL_CONFIG}"

# ตรวจสอบขนาดรวมว่าไม่เกิน 300 MB และคำนวณผลรวม byte จริงของทุกไฟล์
TOTAL_BYTES=$(find "${TARGET_ASSETS}" -type f -printf '%s\n' | awk '{sum += $1} END {print sum}')
if (( TOTAL_BYTES > LIMIT_BYTES )); then
  fail "ขนาด asset รวมเกินขีดจำกัด 300 MB (ขนาดจริง: ${TOTAL_BYTES} bytes)"
fi

FILE_COUNT=$(find "${TARGET_ASSETS}" -type f | wc -l | tr -d '[:space:]')
if (( FILE_COUNT != 772 )); then
  fail "จำนวนไฟล์ asset ไม่ครบ 772 ไฟล์ (ได้ ${FILE_COUNT} ไฟล์)"
fi

CREATED_TIME=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
TOTAL_MB=$(awk "BEGIN {printf \"%.2f\", ${TOTAL_BYTES}/1048576}")

# สร้าง README.md ใต้ data/assets/
cat > "${TARGET_ASSETS}/README.md" <<EOF
# ข้อมูล asset แผนที่: data/assets

- ที่มา: https://protomaps.github.io/basemaps-assets/ (repository: https://github.com/protomaps/basemaps-assets)
- วันเวลาที่ดาวน์โหลด (UTC): ${CREATED_TIME}
- Fontstacks ที่ใช้จริง: Noto Sans Regular, Noto Sans Medium, Noto Sans Italic
- Sprites: v4/light (light.json, light.png, light@2x.json, light@2x.png)
- จำนวนไฟล์ asset: ${FILE_COUNT} ไฟล์
- ขนาดรวม: ${TOTAL_BYTES} bytes (${TOTAL_MB} MB)
- เครดิต: Protomaps basemaps-assets (BSD-3-Clause / SIL Open Font License)
EOF

FILE_COUNT_WITH_README=$((FILE_COUNT + 1))

printf 'กำลังย้าย asset ไปยัง %s...\n' "${ASSETS_DIR}"
rm -rf "${ASSETS_DIR}"
mv "${TARGET_ASSETS}" "${ASSETS_DIR}"

# ยืนยันความสมบูรณ์หลังการติดตั้ง
check_assets_complete || fail "asset ยังไม่สมบูรณ์หลังการติดตั้ง"

printf 'ดาวน์โหลด asset สำเร็จ: %s ไฟล์ (รวม README), ขนาดรวม %s MB (%s bytes)\n' \
  "${FILE_COUNT_WITH_README}" "${TOTAL_MB}" "${TOTAL_BYTES}"
