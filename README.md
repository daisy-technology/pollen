# pollen

แผนที่โลกจากข้อมูล OpenStreetMap: เน้นหน้าจอ (Interface) เปิดเร็ว และใช้พื้นที่เก็บน้อย

- แผนโปรเจกต์: [docs/PLAN.md](docs/PLAN.md)
- สถานะ: M1 เสร็จ (แผนที่โลกภาพรวม + กรุงเทพฯ ละเอียด ชื่อภาษาไทย ใช้งานได้โดยไม่ต่อเน็ตภายนอก) ผลวัดอยู่ที่ [docs/measurements.md](docs/measurements.md) และ [docs/perf-baseline.md](docs/perf-baseline.md)
- เริ่มใช้: `bash scripts/fetch-world.sh` แล้ว `bash scripts/fetch-region.sh` แล้ว `bash scripts/check.sh setup` (ติดตั้ง dependency และโหลดฟอนต์แผนที่) แล้ว `bash scripts/check.sh dev` · วัดความเร็วด้วย `bash scripts/check.sh bench` (ต้องมี Node 22, Rust stable และ Google Chrome)
- ชื่อ pollen แปลว่าละอองเกสร: เล็กมากแต่ไปได้ทั้งโลก ตรงกับเป้าของโปรเจกต์ (เก็บน้อย ดูได้ทั้งโลก)
