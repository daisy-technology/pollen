# คู่มือการทำงานของระบบแคชและโหมดออฟไลน์ (Offline Cache Guide)

เอกสารนี้อธิบายสถาปัตยกรรมการทำงาน นโยบายการจัดการพื้นที่จัดเก็บ และผลการทดสอบระบบแคชออฟไลน์ใน Milestone 3 (M3) ของโปรเจกต์ `pollen`

---

## 1. วัตถุประสงค์และภาพรวม

ระบบแคชของ pollen (`tools/cache` / `pollen-cache`) ถูกออกแบบมาเพื่อให้เว็บแอปพลิเคชันแผนที่สามารถ:
1. **ทำงานเมื่อตัดการเชื่อมต่อไฟล์ `.pmtiles` ได้ (Offline Tiles from Cache)**: ช่วงไบต์ (Range Request) ของไฟล์ `.pmtiles` รวมถึง PMTiles header (`0..16384`) ที่เคยโหลดแล้วจะถูกบันทึกใน IndexedDB เมื่อไม่สามารถเข้าถึง `.pmtiles` ผ่านเครือข่าย แผนที่จะยังคงบูตและเรนเดอร์ข้อมูลที่แคชไว้ได้ (โดยไฟล์แอปและ `data/assets/` ยังต้องเสิร์ฟจากต้นทาง/เครื่อง)
2. **จำกัดเพดานพื้นที่จัดเก็บ (Quota Ceiling)**: ป้องกันไม่ให้แคชเติบโตเกินกำหนด โดยค่าตั้งต้นของแพ็กเกจ `pollen-cache` อยู่ที่ **50 MiB** (`50 * 1024 * 1024` ไบต์) และหน้าเว็บ `apps/web` กำหนดเพดานไว้ที่ **100 MiB** (`100 * 1024 * 1024` ไบต์)
3. **จัดการการขับข้อมูลเก่าออก (LRU Eviction) และความสอดคล้องข้ามอินสแตนซ์**: ใช้ shared write lock ร่วมระดับ storage / `dbName` (ร่วมกับ Web Locks บนเบราว์เซอร์เมื่อใช้ IndexedDB) คำนวณขนาดสุทธิเมื่อเขียนทับ key เดิมโดยไม่ขับข้อมูลอื่นทิ้งเกินจำเป็น และซิงค์ `totalBytes` ผ่าน `summary` store ใน IndexedDB
4. **ตรวจสอบช่วงไบต์และ ETag อย่างเข้มงวด**: ตรวจสอบสถานะ HTTP 200/206 และ `Content-Range` ก่อนคืนค่าหรือบันทึกลงแคช และส่ง `EtagMismatch` (หลังล้างแคชเดิมของ URL นั้น) เมื่อพบ HTTP 412/416 หรือ ETag เปลี่ยน เพื่อให้ PMTiles รีเฟรช header ใหม่ได้
5. **รองรับการยกเลิกคำขอ (`AbortSignal`) และพื้นที่เต็ม (`QuotaExceededError`)**: ตรวจ `signal.aborted` ทั้งก่อน อะเวตระหว่างอ่าน cache hit และระหว่างโหลดเครือข่าย รวมถึงดักจับ `QuotaExceededError` เพื่อล้างรายการเก่าออก 30%
6. **Fallback กรณี IndexedDB ไม่พร้อมหรือถูกบล็อกตอนอัปเกรด**: จัดการ `onversionchange` / `onblocked` timeout (3 วินาที) และสลับไปใช้ `MemoryStorageAdapter` อัตโนมัติ (ข้อจำกัดเมื่ออยู่ในโหมด fallback: ข้อมูลแคชจะอยู่ใน RAM เท่านั้นและไม่คงอยู่หลัง reload หน้า)

---

## 2. โครงสร้างสถาปัตยกรรม (Architecture)

```text
[ MapLibre GL JS ]
        │
        ▼ (pmtiles:// protocol)
[ PMTiles Protocol / Instance ]
        │
        ▼ (getBytes: offset, length, signal, etag)
[ CachedSource (tools/cache) ]
   ├── ตรวจสอบ AbortSignal (ทั้งก่อนและหลัง await cache)
   ├── ค้นหาใน [ TileCache ] (shared storage/dbName lock + net delta overwrite)
   │      ├── Hit  ──► ตรวจสอบ ETag แล้วส่งคืน ArrayBuffer จากแคช (0 network bytes)
   │      └── Miss ──► Range Request ไปยัง Server/Network + ตรวจ 200/206 Content-Range
   │                     ├── ETag เปลี่ยน / 412 / 416 ──► ล้างแคช URL + โยน EtagMismatch
   │                     └── ถูกต้อง ──► บันทึกลง [ StorageAdapter ] + ตรวจเพดาน LRU
   └── Bootstrap (`apps/web/src/main.ts`): ดึง header `0..16384` เก็บในแคชเดียวกัน
```

### คลาสหลักใน `tools/cache/index.mjs`:
- `TileCache`: ผู้จัดการแคชหลัก (ค่าตั้งต้น **50 MiB**; `apps/web` ตั้ง **100 MiB**) จัดคิวเขียนผ่าน lock ร่วม ตรวจโควตา นับ hit/miss/eviction
- `CachedSource`: ตัวครอบตามอินเทอร์เฟซ `Source` ของ PMTiles จัดการ byte-range verification, `ETag` invalidation (`EtagMismatch`), และ `AbortSignal`
- `IndexedDBStorageAdapter`: ตัวจัดเก็บถาวรบนเบราว์เซอร์ (DB v3 แยก stores `meta`, `data`, `summary`) นับขนาดรวมแบบ transactional และปิดการเชื่อมต่ออัตโนมัติบน `onversionchange`
- `MemoryStorageAdapter`: ตัวจัดเก็บใน RAM ใช้ทั้งการทดสอบหน่วยใน Node.js และเป็น fallback อัตโนมัติบนเบราว์เซอร์เมื่อเปิด IndexedDB ไม่ได้

---

## 3. คู่มือการใช้งานและการเริ่มต้นจากเครื่องใหม่

1. **ติดตั้งและเตรียมข้อมูล**:
   - `bash scripts/fetch-world.sh` (ดาวน์โหลดภาพรวมโลก `data/world.pmtiles`)
   - `bash scripts/fetch-thailand.sh` (ดาวน์โหลดประเทศไทย zoom 7–10 `data/thailand.pmtiles`)
   - `bash scripts/fetch-region.sh` (ดาวน์โหลดพื้นที่ละเอียดกรุงเทพฯ `data/region.pmtiles`)
   - `bash scripts/check.sh setup` (ตรวจ `node`, `npm`, `cargo` แล้วรัน `npm ci` และ `bash scripts/fetch-assets.sh`)
2. **ตรวจรับทั้งหมดและใช้งาน**:
   - `bash scripts/check.sh all` (รัน `build` + `test` + `bench` ครบชุดในคำสั่งเดียว)
   - `bash scripts/check.sh dev` (เปิดเว็บสำหรับใช้งานจริง)
3. **บนหน้าจอแผนที่ (`apps/web`)**:
   - แถบ `#region-notice` แสดงขนาดไฟล์และขนาดแคชสะสมเป็น `MB` (คำนวณ `bytes / (1024 * 1024)` อัปเดตเมื่อแผนที่ `idle`) เช่น `ข้อมูลแผนที่ในเครื่อง: ภาพรวมโลก 43.1 MB · ประเทศไทย 20.9 MB · กรุงเทพฯ 45.5 MB · แคช 1.0 MB`
   - ปุ่ม **ล้างแคช** (`#clear-cache-btn`) มุมซ้ายบน ลบข้อมูลในแคชทั้งหมดและรีเซ็ตแถบสถานะเป็น `แคช 0.0 MB`

---

## 4. ผลการทดสอบและการตรวจรับ (Verification)

### 4.1 การทดสอบตรรกะแคช (`node tools/cache/test.mjs` — ผ่าน 12/12 ข้อ)
1. Cache Hit / Miss พื้นฐาน และสถิติ `hits`/`misses`/`totalBytes`
2. เพดานขนาดและการขับรายการเก่าออกด้วย LRU Eviction
3. การเขียนหลายรายการพร้อมกัน (Concurrency serialization) ภายใน instance เดียว
4. การดักจับและจัดการ `QuotaExceededError` จำลอง (prune 30%)
5. การยกเลิกคำขอผ่าน `AbortSignal` ทั้งก่อนเริ่มและระหว่างดึงจาก source
6. การตรวจสอบและสลับ `ETag`
7. การล้างแคช (`clear()`) และรีเซ็ตสถิติ
8. หลาย `TileCache` instance ใช้งาน storage เดียวกันและเขียนพร้อมกัน (`Promise.all`)
9. เขียนทับ key เดิมโดยคำนวณขนาดสุทธิ ไม่ขับรายการอื่นเกินจำเป็น
10. ยกเลิก `AbortSignal` ระหว่างรอ `await` อ่าน cache hit
11. โยน `EtagMismatch` และล้างแคช URL เมื่อ response ETag เปลี่ยนหรือเซิร์ฟเวอร์ตอบ HTTP 412
12. ตรวจขอบเขต HTTP 200 (`Content-Length` และ `offset == 0`) และ 206 (`Content-Range`, ปฏิเสธ header หาย/ช่วงไม่ครบที่ไม่ใช่ EOF, และรองรับช่วงสิ้นสุดไฟล์ EOF จริง)

### 4.2 การทดสอบเว็บ ออฟไลน์ และ error startup (`apps/web/tests/smoke.mjs`)
- **Path traversal**: ทดสอบ `/assets/..%2f...` ได้ HTTP 403
- **แผนที่โลกและกรุงเทพฯ (z13)**: วาด 126 features (โลก) และ 2,500 features (กรุงเทพฯ จาก `region`: 2,484, ป้ายภาษาไทย 61 รายการ)
- **โหมดออฟไลน์เมื่อ reload (`**/*.pmtiles` ถูกบล็อกทั้งหมด)**: โดยที่ `localhost` ยังเสิร์ฟหน้าเว็บและ `data/assets/` ในเครื่อง หลัง reload พบว่าเรนเดอร์ได้ **126/126** features, `cache hits = 12`, **0** map errors และ 0 uncaught JS errors
- **ล้างแคชผ่าน UI**: คลิกปุ่มแล้วขนาดแคชเป็น 0 ไบต์ และแถบสถานะแสดง `แคช 0.0 MB`
- **กรณีผิดพลาดตอนเริ่มต้น (context ใหม่ที่แคชว่าง)**:
  - `world.pmtiles` สูญหาย (404): แสดงข้อความ `ยังไม่มีไฟล์แผนที่`
  - `world.pmtiles` เสียหาย (header ไม่ใช่ `PMTiles`): แสดงข้อความ `เสียหาย`
  - `region.pmtiles` ไม่มี (404): แสดงภาพรวมโลกได้ตามปกติ พร้อมข้อความ `ยังไม่มีข้อมูลละเอียด`

### 4.3 ผลวัดประสิทธิภาพ (`scripts/check.sh bench` — commit `2927062`, `commitDirty: false`)
ไฟล์ผลลัพธ์: [`bench/results/2026-11-17_11-10-01_m3.json`](../bench/results/2026-11-17_11-10-01_m3.json) เทียบกับ [`bench/baseline.json`](../bench/baseline.json) (จำนวน **5** รอบ):

| เมตริก | Baseline M1 | M3 (Median) | Min | Max | เทียบ Baseline |
|---|---:|---:|---:|---:|---:|
| `world-cold: ready time` (ms) | 1,760 | **1,357** | 1,125 | 2,437 | **-22.9%** |
| `world-cold: requests` (`world.pmtiles`) | 10 | **9** | 9 | 9 | **-10.0%** |
| `world-cold: bytes` (`world.pmtiles`) | 434,391 | **434,390** | 434,390 | 434,390 | -0.0% |
| `bangkok-jump: idle time` (ms) | 1,035 | **1,437** | 1,405 | 1,747 | **+38.8%** |
| `bangkok-jump: requests` (`region.pmtiles`) | 8 | **8** | 8 | 8 | 0.0% |
| `bangkok-jump: bytes` (`region.pmtiles`) | 722,108 | **722,108** | 722,108 | 722,108 | 0.0% |
| `pan-zoom: p50` (ms) | 16.7 | **16.7** | 16.7 | 16.7 | 0.0% |
| `pan-zoom: p95` (ms) | 16.8 | **17.1** | 16.9 | 17.2 | **+1.8%** |
| `pan-zoom: jank frames (>33ms)` | 0 | **0** | 0 | 2 | รวม **2** เฟรม (จาก 2,404 เฟรม) |

**ข้อสังเกตและข้อจำกัดของตัวเลขวัดผล**:
- `world-cold` ลดจำนวน request เหลือ **9** (จากเดิม 10) เนื่องจากแชร์ header `0..16384` จากขั้นตอน probe แรกและใช้เวลาลดลง 22.9%; ส่วน `bangkok-jump` เพิ่มขึ้น 38.8% (+402 ms median) เพราะระบบรอการเขียน `IndexedDB` แบบ transactional commit ใน `CachedSource.getBytes()` ให้เสร็จก่อนส่งคืนไทล์เพื่อให้แคชพร้อมใช้งานออฟไลน์ทันทีเมื่อแผนที่ `idle`
- รันบนเครื่อง Windows 11 ผ่าน Vite loopback (`localhost`, ไม่มี latency เครือข่ายจริง), headless Chrome `157.0.8103.79`, viewport `1280×720`, WebGL renderer `ANGLE (AMD Radeon Graphics D3D11)` (hardware GPU ไม่ใช่ software renderer)
- แต่ละรอบเปิด browser context ใหม่ที่ IndexedDB/HTTP cache ว่าง (`world-cold` จึงยังโหลดจาก loopback ไม่ใช่ warm IndexedDB hit) โดยรอบที่ 1 มีค่า warm-up ของ OS/Vite สูงกว่า (`2,437 ms`) ส่วนรอบ 2–5 อยู่ที่ `1,125–1,362 ms`
- `pan-zoom` ได้ p50 ที่ `16.7 ms` (~60 FPS) ทั้ง 5 รอบ (p95 อยู่ที่ `16.9–17.2 ms`, median `17.1 ms`) พบเฟรมกระตุกเกิน 33 ms เฉพาะรอบที่ 5 จำนวน 2 เฟรม (median `0`, min `0`, max `2`) จาก 481+481+481+481+480 = 2,404 เฟรมรวม
