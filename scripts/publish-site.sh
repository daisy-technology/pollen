#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SITE_DIR="${ROOT_DIR}/site"
WEB_DIR="${ROOT_DIR}/apps/web"
DATA_DIR="${ROOT_DIR}/data"
GITHUB_FILE_LIMIT=$((100 * 1024 * 1024))
BRANCH="gh-pages"
dry_run=0
[ "${1:-}" = "--dry-run" ] && dry_run=1

fail() { echo "ข้อผิดพลาด: $*" >&2; exit 1; }

[ -f "${SITE_DIR}/index.html" ] || fail "ไม่พบ site/index.html"
for file in world.pmtiles thailand.pmtiles region.pmtiles; do
  [ -f "${DATA_DIR}/${file}" ] || fail "ไม่พบ data/${file} รัน bash scripts/fetch-world.sh, fetch-thailand.sh และ fetch-region.sh ก่อน"
done
[ -d "${DATA_DIR}/assets/fonts" ] && [ -d "${DATA_DIR}/assets/sprites" ] || fail "ไม่พบ data/assets รัน bash scripts/check.sh setup ก่อน"
remote_url="$(git -C "${ROOT_DIR}" remote get-url origin)" || fail "ไม่พบ remote origin"
source_sha="$(git -C "${ROOT_DIR}" rev-parse --short HEAD)"
if [ -n "$(git -C "${ROOT_DIR}" status --porcelain -- site apps/web)" ]; then
  fail "site/ หรือ apps/web/ มีการแก้ที่ยังไม่ commit ให้ commit ก่อน หน้าเว็บจะได้ตรงกับ commit ที่บันทึกไว้"
fi

work="$(mktemp -d)"
if (( ! dry_run )); then trap 'rm -rf "${work}"' EXIT; fi
cp -R "${SITE_DIR}/." "${work}/"
touch "${work}/.nojekyll"

echo "กำลัง build หน้าแผนที่ (apps/web)..."
(cd "${WEB_DIR}" && npm run -s build >/dev/null)
mkdir -p "${work}/demo/assets"
cp -R "${WEB_DIR}/dist/." "${work}/demo/"
cp "${DATA_DIR}/world.pmtiles" "${DATA_DIR}/thailand.pmtiles" "${DATA_DIR}/region.pmtiles" "${work}/demo/"
cp -R "${DATA_DIR}/assets/fonts" "${DATA_DIR}/assets/sprites" "${work}/demo/assets/"

while IFS= read -r -d '' file; do
  size=$(wc -c < "${file}" | tr -d '[:space:]')
  (( size < GITHUB_FILE_LIMIT )) || fail "${file#${work}/} ใหญ่ ${size} bytes เกินเพดาน 100 MB ของ GitHub"
done < <(find "${work}" -type f -not -path "*/.git/*" -print0)

git -C "${work}" init -q -b "${BRANCH}"
git -C "${work}" add -A
git -C "${work}" -c user.name="$(git -C "${ROOT_DIR}" config user.name)" -c user.email="$(git -C "${ROOT_DIR}" config user.email)" \
  commit -q -m "site: publish from ${source_sha}"

echo "ไฟล์ที่จะขึ้น ${BRANCH} (จาก ${source_sha}):"
git -C "${work}" ls-files | grep -v '^demo/assets/fonts/' | sed 's/^/  /'
echo "  demo/assets/fonts/: $(git -C "${work}" ls-files demo/assets/fonts | wc -l | tr -d '[:space:]') ไฟล์"
echo "ขนาดรวม: $(find "${work}" -type f -not -path "*/.git/*" -exec cat {} + | wc -c | awk '{printf "%.1f MB", $1 / 1048576}')"
if (( dry_run )); then
  echo "(dry run: ไม่ได้ push ไฟล์อยู่ที่ ${work})"
  exit 0
fi
git -C "${work}" push -q --force "${remote_url}" "${BRANCH}:${BRANCH}"
echo "ขึ้น ${BRANCH} แล้ว GitHub Pages จะอัปเดตภายในไม่กี่นาที"
