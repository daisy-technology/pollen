# ไฟล์แผนที่สำหรับพัฒนา

- [world.pmtiles — ภาพรวมโลก zoom 0–6](world.md)
- [thailand.pmtiles — ประเทศไทย zoom 7–10](thailand.md)
- [region.pmtiles — พื้นที่กรุงเทพฯ และใกล้เคียง zoom 7–15](region.md)

เอกสารแต่ละไฟล์บันทึกต้นทาง ขนาด SHA-256 และคำสั่งสร้างซ้ำ
ใช้ `bash scripts/fetch-world.sh`, `bash scripts/fetch-thailand.sh` หรือ `bash scripts/fetch-region.sh` จาก root ของ repo;
ถ้ามีไฟล์อยู่แล้วจะจบทันที ใช้ `FORCE=1` เมื่อต้องการสร้างใหม่

ผลทดลอง M2 อยู่ใน [measurements.md](../docs/measurements.md#m2-ลดขนาดทีละปัจจัย); สร้างซ้ำด้วย `bash scripts/slim-experiments.sh` (offline)
เก็บผลไว้เฉพาะ `world.slim`, `world.z5`, `region.slim`, `region.z14`, `region.nobuildings` ใต้ `data/variants/` เป็นไฟล์ `.pmtiles`
ไฟล์ต้นฉบับ `world.pmtiles` และ `region.pmtiles` ใช้เป็นฐานเทียบทุก variant
