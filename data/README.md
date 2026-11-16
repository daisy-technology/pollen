# ไฟล์แผนที่สำหรับพัฒนา

- [world.pmtiles — ภาพรวมโลก zoom 0–6](world.md)
- [region.pmtiles — พื้นที่กรุงเทพฯ และใกล้เคียง zoom 7–15](region.md)

เอกสารแต่ละไฟล์บันทึกต้นทาง ขนาด SHA-256 และคำสั่งสร้างซ้ำ
ใช้ `bash scripts/fetch-world.sh` หรือ `bash scripts/fetch-region.sh` จาก root ของ repo;
ถ้ามีไฟล์อยู่แล้วจะจบทันที ใช้ `FORCE=1` เมื่อต้องการสร้างใหม่
