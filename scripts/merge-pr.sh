#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "วิธีใช้: bash scripts/merge-pr.sh <เลข PR> [--dry-run]" >&2
  echo "  PR เข้า develop จะ rebase merge แล้วลบ branch งาน" >&2
  echo "  PR จาก develop เข้า main จะ squash merge แล้วจัด develop ให้ตรงกับ main" >&2
  exit 1
}

fail() { echo "ข้อผิดพลาด: $*" >&2; exit 1; }

pr="${1:-}"
[[ "${pr}" =~ ^[0-9]+$ ]] || usage
dry_run=0
[ "${2:-}" = "--dry-run" ] && dry_run=1

for bin in git gh; do
  command -v "${bin}" >/dev/null 2>&1 || fail "ไม่พบคำสั่ง ${bin}"
done

info="$(gh pr view "${pr}" --json baseRefName,headRefName,state -q '"\(.baseRefName) \(.headRefName) \(.state)"')" || fail "อ่าน PR #${pr} ไม่ได้"
read -r base head state <<< "${info}"
[ "${state}" = "OPEN" ] || fail "PR #${pr} ไม่ได้เปิดอยู่ (สถานะ ${state})"

set_develop_force_push() {
  gh api -X PUT "repos/{owner}/{repo}/branches/develop/protection" --input - >/dev/null <<EOF
{"required_status_checks":null,"enforce_admins":false,"required_pull_request_reviews":{"required_approving_review_count":0},"restrictions":null,"allow_force_pushes":$1,"allow_deletions":false}
EOF
}

run() {
  echo "+ $*"
  if (( ! dry_run )); then "$@"; fi
}

case "${base}" in
  develop)
    [ "${head}" != "main" ] || fail "PR จาก main เข้า develop ไม่ใช้วิธีนี้ หลัง release ให้ script จัด develop เอง"
    echo "PR #${pr}: ${head} -> develop ใช้ rebase merge"
    run gh pr merge "${pr}" --rebase --delete-branch
    ;;
  main)
    [ "${head}" = "develop" ] || fail "main รับ PR จาก develop เท่านั้น (PR นี้มาจาก ${head})"
    me="$(gh api user -q .login)"
    permission="$(gh api "repos/{owner}/{repo}/collaborators/${me}/permission" -q .permission)"
    [ "${permission}" = "admin" ] || fail "release เข้า main ต้องให้ admin ทำ (${me} มีสิทธิ์ ${permission}) เพราะขั้นจัด develop ให้ตรงกับ main ต้องปลด branch protection ชั่วคราวซึ่งทำได้เฉพาะ admin"
    echo "PR #${pr}: develop -> main ใช้ squash merge"
    run gh pr merge "${pr}" --squash
    run git fetch origin --quiet
    if (( dry_run )); then
      echo "+ (หลัง merge) ตรวจว่า develop กับ main มีไฟล์ตรงกัน แล้วเปิด force push บน develop ชั่วคราว ย้าย develop ไปที่ main แล้วปิดกลับทันที"
      exit 0
    fi
    develop_sha="$(git rev-parse origin/develop)"
    if ! git diff --quiet origin/main origin/develop; then
      fail "develop มีงานที่ยังไม่อยู่ใน main (มีคน merge เข้า develop ระหว่างทาง) จึงไม่ย้าย develop ให้ ดูวิธีจัดเองใน CONTRIBUTING.md"
    fi
    set_develop_force_push "true"
    trap 'set_develop_force_push "false"' EXIT
    run git -c core.hooksPath=/dev/null push --force-with-lease="develop:${develop_sha}" origin origin/main:refs/heads/develop
    set_develop_force_push "false"
    trap - EXIT
    echo "develop ตรงกับ main แล้ว ($(git rev-parse --short origin/main))"
    ;;
  *)
    fail "PR #${pr} เข้า ${base} ซึ่งไม่อยู่ในกติกา (รับแค่ develop กับ main)"
    ;;
esac
