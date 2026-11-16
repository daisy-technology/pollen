# ประสิทธิภาพและฐานตัวเลขรอบแรก (Perf Baseline)

## วิธีรัน
```bash
bash scripts/check.sh bench
```
รัน 5 รอบ (ปรับจำนวนรอบได้ผ่าน `RUNS=N`) สร้างผลลัพธ์ใน `bench/results/` และเทียบกับ `bench/baseline.json`

## ตารางผลรอบแรก (Baseline)
| เมตริก | Median | Min | Max | หน่วย |
|---|---|---|---|---|
| world-cold: ready time | 1760 | 1605 | 4772 | ms |
| world-cold: requests (world.pmtiles) | 10 | 10 | 10 | reqs |
| world-cold: bytes (world.pmtiles) | 434391 | 434391 | 434391 | bytes |
| bangkok-jump: idle time | 1035 | 1028 | 1396 | ms |
| bangkok-jump: requests (region.pmtiles) | 8 | 8 | 8 | reqs |
| bangkok-jump: bytes (region.pmtiles) | 722108 | 722108 | 722108 | bytes |
| pan-zoom: frame interval p50 | 16.7 | 16.7 | 16.7 | ms (~60 fps) |
| pan-zoom: frame interval p95 | 16.8 | 16.8 | 16.8 | ms |
| pan-zoom: jank frames (>33ms) | 0 | 0 | 0 | frames |

## สภาพเครื่อง
- OS: Windows (x64) · Node.js v22 · Viewport: 1280x720 (Headless)
- Browser: Chrome 157.0.8103.78 (channel: chrome)
- WebGL Renderer: ANGLE (AMD, AMD Radeon (TM) Graphics Direct3D11) (Hardware GPU)
- Data: world.pmtiles (45,128,795 B), region.pmtiles (47,312,193 B) · Commit: 865ef2a

## ข้อจำกัดของตัวเลข
- วัดแบบ local ผ่าน loopback บนเครื่องพัฒนาเดียว ยังไม่ได้สะท้อน network latency จริง
- ตัวเลข framerate ได้จาก hardware GPU (D3D11) หากรันบนสภาพแวดล้อมที่ไม่มี GPU จะ fallback เป็น SwiftShader (software renderer) ซึ่งเฟรมเรตจะต่ำกว่านี้
