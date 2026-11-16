#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
WEB_DIR="${ROOT_DIR}/apps/web"

cmd="${1:-}"

if [ -z "${cmd}" ]; then
  echo "วิธีใช้: bash scripts/check.sh [setup|dev|build|test|all]"
  exit 1
fi

check_rust() {
  local action="$1"
  if [ -f "${ROOT_DIR}/Cargo.toml" ]; then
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
  echo "กำลังติดตั้ง dependency ของ apps/web ตาม lockfile..."
  (cd "${WEB_DIR}" && npm ci)
  echo "ติดตั้ง dependency เรียบร้อย"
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
  echo "กำลังรัน typecheck สำหรับ apps/web..."
  (cd "${WEB_DIR}" && npm run typecheck)
  echo "กำลังรัน smoke test สำหรับ apps/web..."
  (cd "${WEB_DIR}" && node tests/smoke.mjs)
  echo "การทดสอบทั้งหมดผ่าน"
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
  all)
    run_build
    run_test
    ;;
  *)
    echo "คำสั่งย่อยไม่ถูกต้อง: ${cmd} (เลือกได้: setup, dev, build, test, all)" >&2
    exit 1
    ;;
esac
