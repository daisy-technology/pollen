# pollen

แผนที่โลกจากข้อมูล OpenStreetMap: เน้นหน้าจอ (Interface) เปิดเร็ว และใช้พื้นที่เก็บน้อย

- แผนโปรเจกต์: [docs/PLAN.md](docs/PLAN.md)
- สถานะ: M0–M3 เสร็จครบแผน (แผนที่โลกภาพรวม + กรุงเทพฯ ละเอียด ชื่อภาษาไทย · `pollen-cli` วัดขนาด/ตัด attributes · ระบบแคชออฟไลน์ `pollen-cache` + ปุ่มล้างแคช + ทดสอบออฟไลน์ครบ) ผลวัดและคู่มืออยู่ที่ [docs/measurements.md](docs/measurements.md), [docs/slim-compare.md](docs/slim-compare.md), [docs/perf-baseline.md](docs/perf-baseline.md) และ [docs/offline-cache.md](docs/offline-cache.md)
- เริ่มจากเครื่องใหม่: `bash scripts/fetch-world.sh` แล้ว `bash scripts/fetch-region.sh` แล้ว `bash scripts/check.sh setup` (ตรวจ Node/npm/Cargo, ติดตั้ง dependency และดึง glyphs/sprites)
- ตรวจสอบ/รัน: `bash scripts/check.sh all` (build + test + bench ครบชุด), `bash scripts/check.sh test` (รัน Rust + cache tests + typecheck + smoke test), `bash scripts/check.sh dev` (เปิดหน้าเว็บพัฒนา) · ต้องมี Node 22+, Rust stable 1.88+ และ Google Chrome
- ชื่อ pollen แปลว่าละอองเกสร: เล็กมากแต่ไปได้ทั้งโลก ตรงกับเป้าของโปรเจกต์ (เก็บน้อย ดูได้ทั้งโลก)
