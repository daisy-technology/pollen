# ข้อมูลแผนที่ world

ไฟล์: world.pmtiles (ข้อมูล OSM; BBOX ว่างหมายถึงทั้งโลก)

- URL ต้นทาง: https://build.protomaps.com/20261216.pmtiles
- Build key: 20261216.pmtiles
- วันที่ build (จาก key): 2026-12-16
- รายการ build: https://build-metadata.protomaps.dev/builds.json
- Maxzoom ที่ใช้ตัด: 6
- Minzoom ที่ใช้ตัด (ว่าง = ไม่ระบุ): 
- BBOX (ว่าง = ทั้งโลก): 
- ขนาดไฟล์: 45191427 bytes
- SHA-256: 31b6f6a3c54ebdf9846828e9ee4101d5834a807a230cec7a70026f7091d8f441
- วันเวลาที่สร้าง (UTC): 2026-12-17T03:54:56Z
- เวลาตัดไฟล์: 8 วินาที
- โปรแกรม: go-pmtiles v1.31.2
- Release: https://github.com/protomaps/go-pmtiles/releases/download/v1.31.2/go-pmtiles-1.31.2_Darwin_arm64.zip
- SHA-256 ของ release archive: 40528f7f616fcbf91207cd48c8fc023d213f6d86c0cbf1f748732803d1880f3d

คำสั่งทำซ้ำจาก root ของ repo:

```bash
PMTILES_BUILD=20261216.pmtiles OUTPUT_NAME=world BBOX='' MINZOOM='' MAXZOOM=6 FORCE=1 bash scripts/fetch-world.sh
```

คำสั่งที่ใช้ตัดจริง (ไฟล์ชั่วคราวจะย้ายเป็น data/world.pmtiles เมื่อสำเร็จ):

```text
".tools/bin/pmtiles" extract "https://build.protomaps.com/20261216.pmtiles" "data/world.pmtiles" --maxzoom=6
```

เครดิต: © OpenStreetMap contributors — ข้อมูล OpenStreetMap ภายใต้ Open Database License (ODbL) 1.0
(https://www.openstreetmap.org/copyright และ https://opendatacommons.org/licenses/odbl/1-0/).
Protomaps basemap: https://protomaps.com/ — ชุดข้อมูล basemap จาก OpenStreetMap ภายใต้ ODbL;
การระบุแหล่งข้อมูล: https://docs.protomaps.com/basemaps/attribution.

ไฟล์นี้สร้างโดย scripts/fetch-world.sh จากผลจริงทุกครั้งที่ตัดไฟล์สำเร็จ
