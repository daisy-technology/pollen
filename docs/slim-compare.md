# การเปรียบเทียบภาพและความเร็วของแผนที่ลดขนาด (M2)

## วิธีรัน
```bash
# 1. ทดลองลดขนาดข้อมูล
bash scripts/check.sh slim
# 2. เปรียบเทียบภาพและ feature (ระบุ LABEL และ variant)
LABEL=region-z14 VARIANT_REGION=data/variants/region.z14.pmtiles bash scripts/check.sh compare
# 3. วัดความเร็วเทียบ baseline
BENCH_LABEL=slim POLLEN_WORLD_FILE=data/variants/world.slim.pmtiles POLLEN_REGION_FILE=data/variants/region.slim.pmtiles bash scripts/check.sh bench
```

## ตารางสรุปผลการทดสอบ Variant
| Variant | ขนาดไฟล์ (byte) | มุมที่ต่างมากสุด | Feature (เดิม → ใหม่) | Pixel ต่าง (%) | Noise (%) | Ready/Idle ms เทียบ Base | Bytes โหลด เทียบ Base |
|---|---:|---|---:|---:|---:|---:|---:|
| `world.slim` | 40,945,753 (-9.27%) | ไม่มี (ตรงกันทุกมุม) | 124–271 (เท่าเดิม) | 0.000% | 0.000% | 1,580 ms (-1.1%) | 348,271 B (-19.8%) |
| `region.slim` | 46,567,275 (-1.57%) | ไม่มี (ตรงกันทุกมุม) | 968–9,575 (เท่าเดิม); bkk-z16 3,720 (เท่าเดิม) | 0.000% | 0.866%* | 1,032 ms (+2.5%) | 710,223 B (-1.6%) |
| `region.z14` | 23,339,212 (-50.67%) | `bkk-z16` (และ `bkk-z15`) | 3,720 → 563 (-84.9%) | 21.257% | 0.866%* | 1,008 ms (+0.1%) | 727,919 B (+0.8%) |
| `region.nobuildings` | 37,087,070 (-21.61%) | `bkk-z16` (และ `bkk-z15`) | 3,720 → 694 (-81.3%) | 31.714% | 0.866%* | ไม่ได้วัด | ไม่ได้วัด |
| `world.z5` | 15,222,338 (-66.27%) | `thai-z6` | 271 → 147 (-45.8%) | 6.209% | 0.000% | 1,486 ms (-7.0%) | 442,053 B (+1.7%) |

\*หมายเหตุ: Noise 0.866% ที่ `bkk-z16` เกิดจากการวางตำแหน่งป้ายชื่อ (symbol collision) บน worker thread แตกต่างกัน 3 ป้าย เมื่อรันต่อเนื่องหลายมุมกล้อง แต่จำนวน feature รวมและภาพระดับพิกเซลพื้นฐานเมื่อวัดเดี่ยวตรงกัน 100%

## สิ่งที่หายไปใน Variant ที่เสียข้อมูล
- `region.z14`: ที่ `bkk-z15` feature ลดจาก 9,575 เหลือ 1,241 (หาย 8,334; อาคารลดจาก 7,795 เหลือ 45, ถนนลดจาก 1,358 เหลือ 946); ที่ `bkk-z16` feature ลดจาก 3,720 เหลือ 563 (อาคารลดจาก 3,026 เหลือ 25, ถนนลดจาก 498 เหลือ 439, POI ลดจาก 76 เหลือ 15, landuse ลดจาก 88 เหลือ 52) เพราะไม่มีข้อมูลไทล์ระดับ zoom 15 และ overzoom แสดงผลเฉพาะข้อมูลที่มี
- `region.nobuildings`: ตัดเลเยอร์อาคารออกทั้งหมด ส่งผลให้ที่ `bkk-z15` อาคารเหลือ 0 จาก 7,795 feature (feature รวม 9,575 → 1,780) และที่ `bkk-z16` อาคารเหลือ 0 จาก 3,026 feature (feature รวม 3,720 → 694) ส่วนเลเยอร์ถนนและ POI ยังคงอยู่ครบถ้วน
- `world.z5`: ที่ `thai-z6` feature ลดจาก 271 เหลือ 147 (หาย 124 feature) และชื่อป้ายภาษาไทยลดจาก 19 เหลือ 8 ป้าย (places ลดจาก 50 เหลือ 20, roads ลดจาก 60 เหลือ 19, water ลดจาก 46 เหลือ 14) เนื่องจากตัดไทล์ zoom 6 ออก

## ภาพเปรียบเทียบ (ย่อ 960x540 JPEG Q60)
- `bkk-z16` ไฟล์เดิม: ![bkk-z16 original](img/m2/bkk-z16-original.jpg)
- `bkk-z16` `region-z14`: ![bkk-z16 region-z14](img/m2/bkk-z16-region-z14.jpg)
- `bkk-z16` `region-nobuildings`: ![bkk-z16 region-nobuildings](img/m2/bkk-z16-region-nobuildings.jpg)
- `thai-z6` ไฟล์เดิม: ![thai-z6 original](img/m2/thai-z6-original.jpg)
- `thai-z6` `world-z5`: ![thai-z6 world-z5](img/m2/thai-z6-world-z5.jpg)

## ข้อจำกัดของการวัด
- วัดบนเครื่องพัฒนาเครื่องเดียว (Windows x64, Chrome 157, GPU D3D11) ผ่าน loopback ไม่สะท้อน network latency จริง
- กำหนดมุมกล้อง 9 จุดตายตัว จึงสะท้อนเฉพาะพื้นที่ศูนย์กลางกรุงเทพฯ และประเทศไทย
- การเปรียบเทียบความเร็วใช้ค่าเฉลี่ย median จากการทดสอบรอบละ 5 ครั้งในสภาพแวดล้อมที่ตั้งค่า fadeDuration สอดคล้องกับ baseline
