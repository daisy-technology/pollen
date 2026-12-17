# ข้อมูลแผนที่ region

ไฟล์: region.pmtiles (ข้อมูล OSM; BBOX ว่างหมายถึงทั้งโลก)

- URL ต้นทาง: https://build.protomaps.com/20261216.pmtiles
- Build key: 20261216.pmtiles
- วันที่ build (จาก key): 2026-12-16
- รายการ build: https://build-metadata.protomaps.dev/builds.json
- Maxzoom ที่ใช้ตัด: 15
- Minzoom ที่ใช้ตัด (ว่าง = ไม่ระบุ): 7
- BBOX (ว่าง = ทั้งโลก): 100.30,13.45,100.95,14.05
- ขนาดไฟล์: 47695828 bytes
- SHA-256: ab75a5d6b2181145d5c8094bcddf5e0f63a7eb6a85fb6a278eb9f17399ebcbdb
- วันเวลาที่สร้าง (UTC): 2026-12-17T03:55:15Z
- เวลาตัดไฟล์: 16 วินาที
- โปรแกรม: go-pmtiles v1.31.2
- Release: https://github.com/protomaps/go-pmtiles/releases/download/v1.31.2/go-pmtiles-1.31.2_Darwin_arm64.zip
- SHA-256 ของ release archive: 40528f7f616fcbf91207cd48c8fc023d213f6d86c0cbf1f748732803d1880f3d

คำสั่งทำซ้ำจาก root ของ repo:

```bash
PMTILES_BUILD=20261216.pmtiles OUTPUT_NAME=region BBOX='100.30,13.45,100.95,14.05' MINZOOM='7' MAXZOOM=15 FORCE=1 bash scripts/fetch-world.sh
```

คำสั่งที่ใช้ตัดจริง (ไฟล์ชั่วคราวจะย้ายเป็น data/region.pmtiles เมื่อสำเร็จ):

```text
".tools/bin/pmtiles" extract "https://build.protomaps.com/20261216.pmtiles" "data/region.pmtiles" --maxzoom=15 --bbox=100.30,13.45,100.95,14.05 --minzoom=7
```

เครดิต: © OpenStreetMap contributors — ข้อมูล OpenStreetMap ภายใต้ Open Database License (ODbL) 1.0
(https://www.openstreetmap.org/copyright และ https://opendatacommons.org/licenses/odbl/1-0/).
Protomaps basemap: https://protomaps.com/ — ชุดข้อมูล basemap จาก OpenStreetMap ภายใต้ ODbL;
การระบุแหล่งข้อมูล: https://docs.protomaps.com/basemaps/attribution.

ไฟล์นี้สร้างโดย scripts/fetch-world.sh จากผลจริงทุกครั้งที่ตัดไฟล์สำเร็จ
