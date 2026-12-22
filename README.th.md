<p align="center"><img src="docs/brand/logo.svg" width="96" alt="pollen logo"></p>

# pollen

[![License: MIT](https://img.shields.io/badge/license-MIT-0078a8)](LICENSE) ![Node 22+](https://img.shields.io/badge/node-22%2B-1F2A33) ![Rust 1.88+](https://img.shields.io/badge/rust-1.88%2B-1F2A33) ![Map data: ODbL](https://img.shields.io/badge/map%20data-ODbL-F2B705)

[English](README.md) · ภาษาไทย · **[แผนที่สดและ use case](https://daisy-technology.github.io/pollen/)**

แผนที่โลกจาก OpenStreetMap เปิดเร็ว ใช้ได้ตอนออฟไลน์ และกินพื้นที่ไม่ถึง 110 MB

ภาพรวมทั้งโลกเก็บไว้ในเครื่อง (ราว 43 MB, zoom 0–6) ส่วนรายละเอียดเก็บเฉพาะพื้นที่ที่ต้องใช้ (กรุงเทพฯ ราว 45 MB ถึง zoom 15) หน้าเว็บใช้ MapLibre GL JS อ่านไฟล์ PMTiles ส่วน CLI ที่เขียนด้วย Rust ไว้วัดขนาดไฟล์และตัดข้อมูลที่ style ไม่ได้วาดทิ้ง ชื่อบนแผนที่และหน้าจอเป็นภาษาไทย

ผลวัดของ baseline M3 ([docs/perf-baseline.md](docs/perf-baseline.md)): เปิดครั้งแรกภาพรวมโลกพร้อมใช้ในราว 1.6–1.8 วินาที กระโดดไปกรุงเทพฯ นิ่งในราว 1 วินาที เลื่อนแผนที่ได้ 60 fps ไม่มีเฟรมกระตุก

## ใช้ทำอะไรได้

### 1. แผนที่โลกที่ยังใช้ได้ตอนเน็ตหลุด

ไทล์ที่เคยเปิดดูจะถูกเก็บใน IndexedDB (เพดาน 100 MB) พอเน็ตหลุด แผนที่ก็โหลดจากแคชแทน smoke test ตรวจข้อนี้ทุกรอบด้วยการบล็อกคำขอ `.pmtiles` แล้ว reload

```bash
bash scripts/check.sh dev
```

เปิด URL ที่ขึ้นมา เลื่อนดูสักพัก แล้วตัดเน็ตและ reload ได้เลย บรรทัดสถานะบอกพื้นที่ที่ใช้ เช่น `ภาพรวมโลก 43.1 MB · ประเทศไทย 20.9 MB · กรุงเทพฯ 45.5 MB · แคช 0.2 MB` ส่วนปุ่ม `ล้างแคช` ไว้ล้างแคช

### 2. รายละเอียดเต็มของพื้นที่อื่น

`fetch-region.sh` ตัดกรอบพื้นที่ไหนก็ได้ออกจาก build ล่าสุดของ Protomaps โดยอ่านเฉพาะช่วง byte ที่ต้องใช้ ไม่ต้องโหลดทั้งโลก ตัวอย่างเชียงใหม่ข้างล่างใช้เวลาราว 20 วินาที ได้ไฟล์ 2.9 MB

```bash
OUTPUT_NAME=chiangmai BBOX=98.90,18.70,99.05,18.85 MAXZOOM=14 bash scripts/fetch-region.sh
POLLEN_REGION_FILE=data/chiangmai.pmtiles bash scripts/check.sh dev
```

ปุ่ม `กรุงเทพฯ` ยังพาไปกรุงเทพฯ เหมือนเดิม ต้องเลื่อนไปพื้นที่ของคุณเอง

### 3. ดูว่าไฟล์ PMTiles เปลืองพื้นที่ตรงไหน

```bash
cargo run --release -p pollen-cli -- stats data/world.pmtiles
cargo run --release -p pollen-cli -- layers data/region.pmtiles
```

`stats` บอก byte, จำนวนไทล์ และไทล์ซ้ำของแต่ละ zoom ส่วน `layers` บอกจำนวน feature และ byte ของแต่ละ layer ข้อมูลชุดปัจจุบัน layer ที่ใหญ่สุดของทั้งโลกคือ `landuse` ของกรุงเทพฯ คือ `roads`

### 4. ลดขนาดไฟล์โดยหน้าตาแผนที่ไม่เปลี่ยน

```bash
cargo run --release -p pollen-cli -- slim data/world.pmtiles data/world.slim.pmtiles --keep tools/slim/style-usage.tsv
```

คำสั่งนี้ตัด attribute ที่ style ไม่ได้อ่านทิ้งทั้งหมด จาก 45.19 MB เหลือ 41.00 MB (−9.3%) ภาพที่ได้ตรงกันทุก pixel ตัวเลือกอื่นมี `--drop-layer <ชื่อ>` กับ `--maxzoom <z>` การลด zoom สูงสุดลดได้มากที่สุด ภาพรวมโลกที่ zoom 5 ลดไปราว 66% แต่รายละเอียดก็หายตาม ภาพเทียบอยู่ใน [docs/slim-compare.md](docs/slim-compare.md)

### 5. เช็กว่าแก้แล้วแผนที่ช้าลงไหม

```bash
bash scripts/check.sh bench
BENCH_LABEL=slim POLLEN_WORLD_FILE=data/world.slim.pmtiles bash scripts/check.sh bench
```

bench วัดเวลาเปิดครั้งแรก การกระโดดไปกรุงเทพฯ และเวลาต่อเฟรม เทียบกับ `bench/baseline.json` แล้วเขียนผลลง `bench/results/` เทียบได้เฉพาะผลที่วัดด้วย browser ตัวเดียวกัน ผลทุกไฟล์จึงบันทึกชื่อ browser ไว้

## ติดตั้ง

ต้องมี Node 22+, Rust stable 1.88+ และ browser ตระกูล Chromium สักตัว (Chrome, Edge, Brave, Chromium หรือ Vivaldi) หรือใช้ Chromium ของ Playwright ก็ได้

```bash
bash scripts/fetch-world.sh
bash scripts/fetch-thailand.sh
bash scripts/fetch-region.sh
bash scripts/check.sh setup
bash scripts/check.sh test
```

`setup` ติดตั้ง npm package ตาม lockfile ดึง glyph กับ sprite (ราว 11 MB) และเปิด hook ก่อน push ส่วนสามคำสั่ง fetch โหลดรวมราว 110 MB

## คำสั่ง

| คำสั่ง | ทำอะไร |
|---|---|
| `bash scripts/check.sh dev` | เปิด dev server |
| `bash scripts/check.sh test` | Rust tests, cache tests, ทดสอบตัวเลือก browser, typecheck, smoke test (รันเองทุกครั้งที่ `git push`) |
| `bash scripts/check.sh build` | build Rust และเว็บ |
| `bash scripts/check.sh bench` | วัดความเร็ว |
| `bash scripts/check.sh all` | build, test และ bench |

## ตั้งค่า

ฟอนต์ สี สถานที่ และรายการแผนที่อยู่ใน [`apps/web/src/map.config.json`](apps/web/src/map.config.json) วิธีเพิ่มเมืองหรือเปลี่ยนฟอนต์โดยไม่แก้โค้ดอยู่ใน [Map config](docs/map-config-flow.md)

| ตัวแปร | ใช้ที่ | ค่าเริ่มต้น |
|---|---|---|
| `BBOX`, `MINZOOM`, `MAXZOOM`, `OUTPUT_NAME` | `fetch-region.sh` | กรุงเทพฯ `100.30,13.45,100.95,14.05`, zoom 7–15, `region` |
| `PMTILES_BUILD`, `FORCE=1` | `fetch-world.sh`, `fetch-thailand.sh`, `fetch-region.sh` | build ล่าสุด; มีไฟล์อยู่แล้วจะข้าม |
| `POLLEN_WORLD_FILE`, `POLLEN_THAILAND_FILE`, `POLLEN_REGION_FILE` | dev server, smoke test, bench | `data/world.pmtiles`, `data/thailand.pmtiles`, `data/region.pmtiles` |
| `POLLEN_BROWSER` | smoke test, bench, compare | ตัวแรกที่เจอ: Chrome, Edge, Brave, Chromium, Vivaldi แล้วค่อยเป็น Chromium ของ Playwright รับ `firefox`, `webkit` หรือ path ได้ด้วย |
| `RUNS`, `BENCH_LABEL` | bench | `5` รอบ, ไม่มีป้าย |

## ควรรู้

- **Protomaps ลบ build เก่าทิ้ง** build ที่ baseline ใช้ (`20261116`) ตอนนี้ตอบ 404 แล้ว เครื่องใหม่จึงได้ build ล่าสุดเสมอ ส่วน `data/world.md`, `data/thailand.md` กับ `data/region.md` บันทึกว่าโหลดอะไรมาจริง
- **baseline วัดบน Chrome** ผล bench ที่วัดบน Brave หรือ Firefox เอามาเทียบกับ baseline ตรง ๆ ไม่ได้
- **ต้องแสดง © OpenStreetMap บนแผนที่เสมอ** ข้อมูลใช้สัญญา ODbL ซึ่งกำหนดให้แสดงที่มา

## โครง repo

```text
apps/web/            หน้าเว็บ MapLibre และ smoke test
crates/pollen-cli/   stats, layers และ slim สำหรับ PMTiles
tools/cache/         pollen-cache: แคชไทล์ออฟไลน์ (IndexedDB หรือ memory)
tools/browser/       เลือก browser สำหรับทดสอบ
tools/perf/          bench และเทียบภาพ
scripts/             fetch, check, merge-pr, publish-site
site/                หน้าโชว์เคสบน GitHub Pages
data/                ไฟล์แผนที่ (ไม่ขึ้น git) และบันทึกที่มา
docs/                แผน ผลวัด และคู่มือ
```

## สถานะ

M0–M3 เสร็จแล้ว ได้ภาพรวมโลก กรุงเทพฯ แบบละเอียดพร้อมชื่อภาษาไทย เครื่องมือวัดและลดขนาด และแคชออฟไลน์ แผนกับผลของแต่ละ milestone อยู่ที่ [docs/PLAN.md](docs/PLAN.md), [docs/measurements.md](docs/measurements.md) และ [docs/offline-cache.md](docs/offline-cache.md)

## ร่วมพัฒนา

อ่าน [CONTRIBUTING.th.md](CONTRIBUTING.th.md) ก่อน มีเรื่อง branch, วิธี merge, ด่านตรวจในเครื่อง และ browser ที่ใช้ทดสอบ

## สัญญาอนุญาต

โค้ดใช้ [MIT](LICENSE) ข้อมูลแผนที่ © OpenStreetMap contributors ใช้สัญญา [ODbL](https://opendatacommons.org/licenses/odbl/1-0/)
