# ข้อมูลแผนที่ world

ไฟล์: world.pmtiles (ข้อมูล OSM; BBOX ว่างหมายถึงทั้งโลก)

- URL ต้นทาง: https://build.protomaps.com/20261116.pmtiles
- Build key: 20261116.pmtiles
- วันที่ build (จาก key): 2026-11-16
- รายการ build: https://build-metadata.protomaps.dev/builds.json
- Maxzoom ที่ใช้ตัด: 6
- Minzoom ที่ใช้ตัด (ว่าง = ไม่ระบุ): 
- BBOX (ว่าง = ทั้งโลก): 
- ขนาดไฟล์: 45128795 bytes
- SHA-256: 187c2108cc8000985978cc7cfa6da7bda58b24d87441a535c2051546f3dcf0aa
- วันเวลาที่สร้าง (UTC): 2026-11-16T12:25:02Z
- เวลาตัดไฟล์: 5 วินาที
- โปรแกรม: go-pmtiles v1.31.2
- Release: https://github.com/protomaps/go-pmtiles/releases/download/v1.31.2/go-pmtiles_1.31.2_Windows_x86_64.zip
- SHA-256 ของ release archive: a658baa4d7e55020aef6ca17bd9ff9faa1582671266b36f58c52db0ac8e785a1

คำสั่งทำซ้ำจาก root ของ repo:

```bash
PMTILES_BUILD=20261116.pmtiles OUTPUT_NAME=world BBOX='' MINZOOM='' MAXZOOM=6 FORCE=1 bash scripts/fetch-world.sh
```

คำสั่งที่ใช้ตัดจริง (ไฟล์ชั่วคราวจะย้ายเป็น data/world.pmtiles เมื่อสำเร็จ):

```text
".tools/bin/pmtiles" extract "https://build.protomaps.com/20261116.pmtiles" "data/world.pmtiles" --maxzoom=6
```

เครดิต: © OpenStreetMap contributors — ข้อมูล OpenStreetMap ภายใต้ Open Database License (ODbL) 1.0
(https://www.openstreetmap.org/copyright และ https://opendatacommons.org/licenses/odbl/1-0/).
Protomaps basemap: https://protomaps.com/ — ชุดข้อมูล basemap จาก OpenStreetMap ภายใต้ ODbL;
การระบุแหล่งข้อมูล: https://docs.protomaps.com/basemaps/attribution.

ไฟล์นี้สร้างโดย scripts/fetch-world.sh จากผลจริงทุกครั้งที่ตัดไฟล์สำเร็จ
