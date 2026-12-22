#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
WEB_DIR="${ROOT_DIR}/apps/web"

cmd="${1:-}"

if [ -z "${cmd}" ]; then
  echo "วิธีใช้: bash scripts/check.sh [setup|dev|build|test|web|bench|slim|compare|all]"
  exit 1
fi

check_rust() {
  local action="$1"
  if [ -f "${ROOT_DIR}/Cargo.toml" ]; then
    if ! command -v cargo >/dev/null 2>&1; then
      if [ -d "${HOME}/.cargo/bin" ]; then
        export PATH="${HOME}/.cargo/bin:${PATH}"
      fi
    fi
    if ! command -v cargo >/dev/null 2>&1; then
      echo "ข้อผิดพลาด: พบ Cargo.toml แต่ไม่มีคำสั่ง cargo ในระบบ" >&2
      exit 1
    fi
    echo "กำลังรัน cargo ${action}..."
    if [ "${action}" = "build" ]; then
      (cd "${ROOT_DIR}" && cargo build --workspace --locked)
    elif [ "${action}" = "test" ]; then
      (cd "${ROOT_DIR}" && cargo test --workspace --locked)
    fi
  else
    echo "ข้าม Rust: ยังไม่มี Cargo.toml"
  fi
}

run_setup() {
  echo "กำลังตรวจ prerequisites (Node, npm, Cargo)..."
  for bin in node npm; do
    if ! command -v "${bin}" >/dev/null 2>&1; then
      echo "ข้อผิดพลาด: ไม่พบคำสั่ง ${bin} ในระบบ (ต้องใช้ Node 22+)" >&2
      exit 1
    fi
  done
  if ! command -v cargo >/dev/null 2>&1 && [ -d "${HOME}/.cargo/bin" ]; then
    export PATH="${HOME}/.cargo/bin:${PATH}"
  fi
  if ! command -v cargo >/dev/null 2>&1; then
    echo "ข้อผิดพลาด: ไม่พบคำสั่ง cargo ในระบบ (ต้องใช้ Rust stable 1.88+)" >&2
    exit 1
  fi
  echo "กำลังติดตั้ง dependency ของ apps/web ตาม lockfile..."
  (cd "${WEB_DIR}" && npm ci)
  echo "ติดตั้ง dependency เรียบร้อย"
  echo "กำลังดึง asset ของแผนที่ (glyphs และ sprites)..."
  (cd "${ROOT_DIR}" && bash scripts/fetch-assets.sh)
  if git -C "${ROOT_DIR}" rev-parse --git-dir >/dev/null 2>&1; then
    git -C "${ROOT_DIR}" config core.hooksPath .githooks
    echo "ตั้ง git config core.hooksPath=.githooks แล้ว: ก่อน push ทุกครั้งจะรัน bash scripts/check.sh test (ข้ามได้ด้วย git push --no-verify)"
  fi
}

run_dev() {
  echo "กำลังเริ่ม dev server สำหรับ apps/web..."
  (cd "${WEB_DIR}" && npm run dev)
}

run_build() {
  check_rust "build"
  echo "กำลัง build apps/web..."
  (cd "${WEB_DIR}" && npm run build)
  echo "build สำเร็จ"
}

run_test() {
  check_rust "test"
  echo "กำลังรันการทดสอบตรรกะ cache (tools/cache)..."
  (cd "${ROOT_DIR}" && node tools/cache/test.mjs)
  echo "กำลังรันการทดสอบตัวเลือก browser (tools/browser)..."
  (cd "${ROOT_DIR}" && node tools/browser/test.mjs)
  echo "กำลังรันการทดสอบ style ของแผนที่..."
  (cd "${WEB_DIR}" && node tests/map-style.mjs)
  echo "กำลังรัน typecheck สำหรับ apps/web..."
  (cd "${WEB_DIR}" && npm run typecheck)
  echo "กำลังรัน smoke test สำหรับ apps/web..."
  (cd "${WEB_DIR}" && node tests/smoke.mjs)
  echo "การทดสอบทั้งหมดผ่าน"
}

run_web() {
  echo "กำลังรัน typecheck สำหรับ apps/web..."
  (cd "${WEB_DIR}" && npm run typecheck)
  echo "กำลัง build apps/web..."
  (cd "${WEB_DIR}" && npm run build)
  echo "กำลังรัน smoke test สำหรับ apps/web..."
  (cd "${WEB_DIR}" && node tests/smoke.mjs)
  echo "การทดสอบ web ทั้งหมดผ่าน"
}

run_bench() {
  echo "กำลังรันตัววัดความเร็ว (bench)..."
  (cd "${ROOT_DIR}" && node tools/perf/run.mjs)
}

run_slim() {
  echo "กำลังรันการทดลองลดขนาด (slim experiments)..."
  (cd "${ROOT_DIR}" && bash scripts/slim-experiments.sh)
}

run_compare() {
  echo "กำลังรันตัวเปรียบเทียบภาพ (compare)..."
  (cd "${ROOT_DIR}" && node tools/perf/compare.mjs)
}

case "${cmd}" in
  setup)
    run_setup
    ;;
  dev)
    run_dev
    ;;
  build)
    run_build
    ;;
  test)
    run_test
    ;;
  web)
    run_web
    ;;
  bench)
    run_bench
    ;;
  slim)
    run_slim
    ;;
  compare)
    run_compare
    ;;
  all)
    run_build
    run_test
    run_bench
    ;;
  *)
    echo "คำสั่งย่อยไม่ถูกต้อง: ${cmd} (เลือกได้: setup, dev, build, test, web, bench, slim, compare, all)" >&2
    exit 1
    ;;
esac
