#!/usr/bin/env bash
set -euo pipefail

# shortcut: ทดสอบเฉพาะ Windows (bash -n); การดาวน์โหลดจริงและ macOS/Linux ยังไม่ได้ทดสอบ
ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
DATA="$ROOT/data"
BIN="$ROOT/.tools/bin"
OUTPUT_NAME=${OUTPUT_NAME:-world}
[[ "$OUTPUT_NAME" =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]*$ ]] || { printf 'ข้อผิดพลาด: OUTPUT_NAME ต้องใช้ตัวอักษร ตัวเลข _ หรือ -\n' >&2; exit 1; }
OUTPUT="$DATA/$OUTPUT_NAME.pmtiles"
VERSION=1.31.2
MAXZOOM=${MAXZOOM:-6}
BBOX=${BBOX:-}
MINZOOM=${MINZOOM:-}
LIMIT=1000000000
WORK=''
INSTALL=''

fail() { printf 'ข้อผิดพลาด: %s\n' "$*" >&2; exit 1; }
cleanup() {
  # ตรวจ absolute path ให้อยู่ใต้โฟลเดอร์งานก่อนลบแบบ recursive
  case "$WORK" in "$DATA"/.fetch-world.??????) rm -rf -- "$WORK" ;; esac
  case "$INSTALL" in "$BIN"/.fetch-world.??????) rm -rf -- "$INSTALL" ;; esac
  return 0
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [[ -f "$OUTPUT" && ${FORCE:-0} != 1 ]]; then
  printf 'มีไฟล์ data/%s.pmtiles อยู่แล้ว; ใช้ FORCE=1 เพื่อสร้างใหม่\n' "$OUTPUT_NAME"
  exit 0
fi
[[ "$MAXZOOM" =~ ^([0-9]|[12][0-9]|30)$ ]] || fail 'MAXZOOM ต้องเป็นจำนวนเต็ม 0–30'
if [[ -n "$MINZOOM" ]]; then
  [[ "$MINZOOM" =~ ^([0-9]|[12][0-9]|30)$ ]] || fail 'MINZOOM ต้องเป็นจำนวนเต็ม 0–30 หรือว่าง'
  (( MINZOOM <= MAXZOOM )) || fail 'MINZOOM ต้องไม่มากกว่า MAXZOOM'
fi

for cmd in curl uname df awk sed tr sort tail wc mktemp date mkdir rm mv chmod cat; do
  command -v "$cmd" >/dev/null || fail "ไม่พบโปรแกรม $cmd"
done
if command -v sha256sum >/dev/null; then
  hash_file() { sha256sum "$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null; then
  hash_file() { shasum -a 256 "$1" | awk '{print $1}'; }
else
  fail 'ไม่พบ sha256sum หรือ shasum'
fi

WINDOWS=0
case "$(uname -s)/$(uname -m)" in
  MINGW*/x86_64|MSYS*/x86_64|CYGWIN*/x86_64)
    WINDOWS=1
    ASSET="go-pmtiles_${VERSION}_Windows_x86_64.zip"
    EXPECTED=a658baa4d7e55020aef6ca17bd9ff9faa1582671266b36f58c52db0ac8e785a1
    EXE=pmtiles.exe ;;
  Darwin/arm64|Darwin/aarch64)
    ASSET="go-pmtiles-${VERSION}_Darwin_arm64.zip"
    EXPECTED=40528f7f616fcbf91207cd48c8fc023d213f6d86c0cbf1f748732803d1880f3d
    EXE=pmtiles ;;
  Darwin/x86_64)
    ASSET="go-pmtiles-${VERSION}_Darwin_x86_64.zip"
    EXPECTED=1f0dc02eee6c58312dd6c509faee1b5c32f0596568af1bf51f1b034e7a88a65b
    EXE=pmtiles ;;
  Linux/x86_64)
    ASSET="go-pmtiles_${VERSION}_Linux_x86_64.tar.gz"
    EXPECTED=3ed7dbf4ec2e6dfe5e25b6f70d1ffc932729f93c86db353bf514dd71010a312f
    EXE=pmtiles ;;
  *) fail 'รองรับ Windows x86_64, macOS arm64/x86_64 และ Linux x86_64 เท่านั้น' ;;
esac
if [[ "$ASSET" == *.zip ]]; then
  command -v unzip >/dev/null || fail 'ไม่พบ unzip'
else
  command -v tar >/dev/null || fail 'ไม่พบ tar'
fi
if (( WINDOWS )); then
  command -v cygpath >/dev/null || fail 'ไม่พบ cygpath ของ Git Bash'
fi
native_path() {
  if (( WINDOWS )); then cygpath -am "$1"; else printf '%s\n' "$1"; fi
}
file_size() { wc -c < "$1" | tr -d '[:space:]'; }
check_space() {
  local available
  available=$(df -Pk "$DATA" | awk 'END {print $4}')
  [[ "$available" =~ ^[0-9]+$ ]] || fail 'อ่านพื้นที่ว่างจาก df ไม่สำเร็จ'
  (( available >= 2097152 )) || fail "พื้นที่ว่างน้อยกว่า 2 GiB (เหลือ $available KiB)"
}

mkdir -p -- "$DATA" "$BIN"
check_space
WORK=$(mktemp -d "$DATA/.fetch-world.XXXXXX")
INSTALL=$(mktemp -d "$BIN/.fetch-world.XXXXXX")

BUILD=${PMTILES_BUILD:-}
if [[ -z "$BUILD" ]]; then
  printf 'กำลังอ่านรายการ build ล่าสุดของ Protomaps\n'
  curl --fail --location --silent --show-error \
    https://build-metadata.protomaps.dev/builds.json -o "$WORK/builds.json"
  # อ่าน token ที่เป็น build key ได้ทั้ง JSON array และ object แล้วเลือก key มากสุด
  BUILD=$(tr '"' '\n' < "$WORK/builds.json" | \
    sed -nE '/^[0-9]{8}\.pmtiles$/p' | LC_ALL=C sort | tail -n 1)
fi
[[ "$BUILD" =~ ^[0-9]{8}\.pmtiles$ ]] || fail 'ไม่พบ build key ในรูป YYYYMMDD.pmtiles; ตรวจ metadata หรือ PMTILES_BUILD'
URL="https://build.protomaps.com/$BUILD"
RELEASE_URL="https://github.com/protomaps/go-pmtiles/releases/download/v$VERSION/$ASSET"
printf 'กำลังดาวน์โหลด pmtiles v%s และตรวจ SHA-256\n' "$VERSION"
curl --fail --location --silent --show-error "$RELEASE_URL" -o "$INSTALL/$ASSET"
# v1.31.2 ไม่มี checksums file; ค่าเหล่านี้มาจาก digest ของ GitHub release API ตามบรีฟข้อ 6
ACTUAL=$(hash_file "$INSTALL/$ASSET")
if [[ "$ACTUAL" != "$EXPECTED" ]]; then
  rm -f -- "$INSTALL/$ASSET"
  fail "SHA-256 ของ $ASSET ไม่ตรง: ต้องเป็น $EXPECTED แต่ได้ $ACTUAL (ลบไฟล์แล้ว)"
fi
if [[ "$ASSET" == *.zip ]]; then
  unzip -q -j "$INSTALL/$ASSET" "$EXE" -d "$INSTALL"
else
  tar -xzf "$INSTALL/$ASSET" -C "$INSTALL" "$EXE"
fi
chmod +x "$INSTALL/$EXE"
mv -f -- "$INSTALL/$EXE" "$BIN/$EXE"
PMTILES="$BIN/$EXE"

check_space
TEMP_OUTPUT="$WORK/$OUTPUT_NAME.pmtiles"
NATIVE_OUTPUT=$(native_path "$TEMP_OUTPUT")
START=$(date +%s)
printf 'กำลังตัด %s ถึง zoom %s โดยอ่านเฉพาะช่วง byte\n' "$BUILD" "$MAXZOOM"
EXTRACT_ARGS=("--maxzoom=$MAXZOOM")
[[ -z "$BBOX" ]] || EXTRACT_ARGS+=("--bbox=$BBOX")
[[ -z "$MINZOOM" ]] || EXTRACT_ARGS+=("--minzoom=$MINZOOM")
if MSYS_NO_PATHCONV=1 "$PMTILES" extract "$URL" "$NATIVE_OUTPUT" "${EXTRACT_ARGS[@]}"; then
  :
else
  STATUS=$?
  fail "pmtiles extract ล้มเหลว (exit $STATUS); ดู error ด้านบน ไม่ลองซ้ำ"
fi
ELAPSED=$(( $(date +%s) - START ))
[[ -s "$TEMP_OUTPUT" ]] || fail 'ไม่มีไฟล์ผลลัพธ์หรือไฟล์ว่าง'
SIZE=$(file_size "$TEMP_OUTPUT")
(( SIZE <= LIMIT )) || fail "ผลลัพธ์เกิน 1 GB ($SIZE bytes); ไม่ลองซ้ำ"
MSYS_NO_PATHCONV=1 "$PMTILES" show "$NATIVE_OUTPUT"
SHA256=$(hash_file "$TEMP_OUTPUT")
CREATED=$(date -u '+%Y-%m-%dT%H:%M:%SZ')
BUILD_DATE="${BUILD:0:4}-${BUILD:4:2}-${BUILD:6:2}"
cat > "$WORK/$OUTPUT_NAME.md" <<EOF
# ข้อมูลแผนที่ $OUTPUT_NAME

ไฟล์: $OUTPUT_NAME.pmtiles (ข้อมูล OSM; BBOX ว่างหมายถึงทั้งโลก)

- URL ต้นทาง: $URL
- Build key: $BUILD
- วันที่ build (จาก key): $BUILD_DATE
- รายการ build: https://build-metadata.protomaps.dev/builds.json
- Maxzoom ที่ใช้ตัด: $MAXZOOM
- Minzoom ที่ใช้ตัด (ว่าง = ไม่ระบุ): $MINZOOM
- BBOX (ว่าง = ทั้งโลก): $BBOX
- ขนาดไฟล์: $SIZE bytes
- SHA-256: $SHA256
- วันเวลาที่สร้าง (UTC): $CREATED
- เวลาตัดไฟล์: $ELAPSED วินาที
- โปรแกรม: go-pmtiles v$VERSION
- Release: $RELEASE_URL
- SHA-256 ของ release archive: $ACTUAL

คำสั่งทำซ้ำจาก root ของ repo:

\`\`\`bash
PMTILES_BUILD=$BUILD OUTPUT_NAME=$OUTPUT_NAME BBOX='$BBOX' MINZOOM='$MINZOOM' MAXZOOM=$MAXZOOM FORCE=1 bash scripts/fetch-world.sh
\`\`\`

คำสั่งที่ใช้ตัดจริง (ไฟล์ชั่วคราวจะย้ายเป็น data/$OUTPUT_NAME.pmtiles เมื่อสำเร็จ):

\`\`\`text
".tools/bin/pmtiles" extract "$URL" "data/$OUTPUT_NAME.pmtiles" ${EXTRACT_ARGS[*]}
\`\`\`

เครดิต: © OpenStreetMap contributors — ข้อมูล OpenStreetMap ภายใต้ Open Database License (ODbL) 1.0
(https://www.openstreetmap.org/copyright และ https://opendatacommons.org/licenses/odbl/1-0/).
Protomaps basemap: https://protomaps.com/ — ชุดข้อมูล basemap จาก OpenStreetMap ภายใต้ ODbL;
การระบุแหล่งข้อมูล: https://docs.protomaps.com/basemaps/attribution.

ไฟล์นี้สร้างโดย scripts/fetch-world.sh จากผลจริงทุกครั้งที่ตัดไฟล์สำเร็จ
EOF
mv -f -- "$TEMP_OUTPUT" "$OUTPUT"
mv -f -- "$WORK/$OUTPUT_NAME.md" "$DATA/$OUTPUT_NAME.md"
printf 'สร้าง data/%s.pmtiles สำเร็จ: %s bytes, SHA-256 %s, ใช้เวลา %s วินาที\n' "$OUTPUT_NAME" "$SIZE" "$SHA256" "$ELAPSED"
