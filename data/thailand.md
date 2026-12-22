# ข้อมูลแผนที่ thailand

ไฟล์: thailand.pmtiles (ข้อมูล OSM; BBOX ว่างหมายถึงทั้งโลก)

- URL ต้นทาง: https://build.protomaps.com/20261216.pmtiles
- Build key: 20261216.pmtiles
- วันที่ build (จาก key): 2026-12-16
- รายการ build: https://build-metadata.protomaps.dev/builds.json
- Maxzoom ที่ใช้ตัด: 10
- Minzoom ที่ใช้ตัด (ว่าง = ไม่ระบุ): 7
- BBOX (ว่าง = ทั้งโลก): 97.3,5.6,105.7,20.5
- ขนาดไฟล์: 21955513 bytes
- SHA-256: 9b540bc58a1059c0392fe366b6354387464b4748e6ac62eef291cac686885eb4
- วันเวลาที่สร้าง (UTC): 2026-12-22T03:13:31Z
- เวลาตัดไฟล์: 15 วินาที
- โปรแกรม: go-pmtiles v1.31.2
- Release: https://github.com/protomaps/go-pmtiles/releases/download/v1.31.2/go-pmtiles-1.31.2_Darwin_arm64.zip
- SHA-256 ของ release archive: 40528f7f616fcbf91207cd48c8fc023d213f6d86c0cbf1f748732803d1880f3d

คำสั่งทำซ้ำจาก root ของ repo:

```bash
PMTILES_BUILD=20261216.pmtiles OUTPUT_NAME=thailand BBOX='97.3,5.6,105.7,20.5' MINZOOM='7' MAXZOOM=10 FORCE=1 bash scripts/fetch-world.sh
```

คำสั่งที่ใช้ตัดจริง (ไฟล์ชั่วคราวจะย้ายเป็น data/thailand.pmtiles เมื่อสำเร็จ):

```text
".tools/bin/pmtiles" extract "https://build.protomaps.com/20261216.pmtiles" "data/thailand.pmtiles" --maxzoom=10 --bbox=97.3,5.6,105.7,20.5 --minzoom=7
```

เครดิต: © OpenStreetMap contributors — ข้อมูล OpenStreetMap ภายใต้ Open Database License (ODbL) 1.0
(https://www.openstreetmap.org/copyright และ https://opendatacommons.org/licenses/odbl/1-0/).
Protomaps basemap: https://protomaps.com/ — ชุดข้อมูล basemap จาก OpenStreetMap ภายใต้ ODbL;
การระบุแหล่งข้อมูล: https://docs.protomaps.com/basemaps/attribution.

ไฟล์นี้สร้างโดย scripts/fetch-world.sh จากผลจริงทุกครั้งที่ตัดไฟล์สำเร็จ
