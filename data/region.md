# ข้อมูลแผนที่ region

ไฟล์: region.pmtiles (ข้อมูล OSM; BBOX ว่างหมายถึงทั้งโลก)

- URL ต้นทาง: https://build.protomaps.com/20261116.pmtiles
- Build key: 20261116.pmtiles
- วันที่ build (จาก key): 2026-11-16
- รายการ build: https://build-metadata.protomaps.dev/builds.json
- Maxzoom ที่ใช้ตัด: 15
- Minzoom ที่ใช้ตัด (ว่าง = ไม่ระบุ): 7
- BBOX (ว่าง = ทั้งโลก): 100.30,13.45,100.95,14.05
- ขนาดไฟล์: 47312193 bytes
- SHA-256: f26778b9875376e797a10a84772c308dcd42444d355fe25417ab4baa1bd754b4
- วันเวลาที่สร้าง (UTC): 2026-11-16T12:24:55Z
- เวลาตัดไฟล์: 18 วินาที
- โปรแกรม: go-pmtiles v1.31.2
- Release: https://github.com/protomaps/go-pmtiles/releases/download/v1.31.2/go-pmtiles_1.31.2_Windows_x86_64.zip
- SHA-256 ของ release archive: a658baa4d7e55020aef6ca17bd9ff9faa1582671266b36f58c52db0ac8e785a1

คำสั่งทำซ้ำจาก root ของ repo:

```bash
PMTILES_BUILD=20261116.pmtiles OUTPUT_NAME=region BBOX='100.30,13.45,100.95,14.05' MINZOOM='7' MAXZOOM=15 FORCE=1 bash scripts/fetch-world.sh
```

คำสั่งที่ใช้ตัดจริง (ไฟล์ชั่วคราวจะย้ายเป็น data/region.pmtiles เมื่อสำเร็จ):

```text
".tools/bin/pmtiles" extract "https://build.protomaps.com/20261116.pmtiles" "data/region.pmtiles" --maxzoom=15 --bbox=100.30,13.45,100.95,14.05 --minzoom=7
```

เครดิต: © OpenStreetMap contributors — ข้อมูล OpenStreetMap ภายใต้ Open Database License (ODbL) 1.0
(https://www.openstreetmap.org/copyright และ https://opendatacommons.org/licenses/odbl/1-0/).
Protomaps basemap: https://protomaps.com/ — ชุดข้อมูล basemap จาก OpenStreetMap ภายใต้ ODbL;
การระบุแหล่งข้อมูล: https://docs.protomaps.com/basemaps/attribution.

ไฟล์นี้สร้างโดย scripts/fetch-world.sh จากผลจริงทุกครั้งที่ตัดไฟล์สำเร็จ
