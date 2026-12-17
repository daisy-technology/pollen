#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SITE_DIR="${ROOT_DIR}/site"
BRANCH="gh-pages"
dry_run=0
[ "${1:-}" = "--dry-run" ] && dry_run=1

fail() { echo "ข้อผิดพลาด: $*" >&2; exit 1; }

[ -f "${SITE_DIR}/index.html" ] || fail "ไม่พบ site/index.html"
remote_url="$(git -C "${ROOT_DIR}" remote get-url origin)" || fail "ไม่พบ remote origin"
source_sha="$(git -C "${ROOT_DIR}" rev-parse --short HEAD)"
if [ -n "$(git -C "${ROOT_DIR}" status --porcelain -- site)" ]; then
  fail "site/ มีการแก้ที่ยังไม่ commit ให้ commit ก่อน หน้าเว็บจะได้ตรงกับ commit ที่บันทึกไว้"
fi

work="$(mktemp -d)"
trap 'rm -rf "${work}"' EXIT
cp -R "${SITE_DIR}/." "${work}/"
touch "${work}/.nojekyll"

git -C "${work}" init -q -b "${BRANCH}"
git -C "${work}" add -A
git -C "${work}" -c user.name="$(git -C "${ROOT_DIR}" config user.name)" -c user.email="$(git -C "${ROOT_DIR}" config user.email)" \
  commit -q -m "site: publish from ${source_sha}"

echo "ไฟล์ที่จะขึ้น ${BRANCH} (จาก ${source_sha}):"
git -C "${work}" ls-files | sed 's/^/  /'
if (( dry_run )); then
  echo "(dry run: ไม่ได้ push)"
  exit 0
fi
git -C "${work}" push -q --force "${remote_url}" "${BRANCH}:${BRANCH}"
echo "ขึ้น ${BRANCH} แล้ว GitHub Pages จะอัปเดตภายในไม่กี่นาที"
