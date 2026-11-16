# pollen

แผนที่โลกจากข้อมูล OpenStreetMap: เน้นหน้าจอ (Interface) เปิดเร็ว และใช้พื้นที่เก็บน้อย

- แผนโปรเจกต์: [docs/PLAN.md](docs/PLAN.md)
- สถานะ: M0 เสร็จ (เปิดเห็นแผนที่โลกจากข้อมูล OSM จริง และวัดขนาดไฟล์ชุดแรก — ผลอยู่ที่ [docs/measurements.md](docs/measurements.md))
- เริ่มใช้: `bash scripts/fetch-world.sh` แล้ว `bash scripts/check.sh setup` แล้ว `bash scripts/check.sh dev` (ต้องมี Node 22, Rust stable และ Google Chrome สำหรับ smoke test)
- ชื่อ pollen แปลว่าละอองเกสร: เล็กมากแต่ไปได้ทั้งโลก ตรงกับเป้าของโปรเจกต์ (เก็บน้อย ดูได้ทั้งโลก)
