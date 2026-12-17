# SRS: ดูแล repo, ขั้นตอน branch และ branding (issue #11)

## 1. วัตถุประสงค์

M0–M3 จบแล้ว แต่ repo ยังพึ่งความจำของคนทำ ขั้นตอน branch ไม่ได้เขียนไว้ ไม่มี LICENSE ไม่มีด่านตรวจก่อน push และการทดสอบบังคับให้มี Google Chrome เครื่องที่มีแค่ Brave ก็รันทดสอบไม่ได้เลย งานนี้ปิดช่องเหล่านี้ให้คนใหม่ clone แล้วทำงานต่อได้ทันที

## 2. ขอบเขต

- ในขอบเขต: ขั้นตอน branch, การป้องกัน branch, ไฟล์พื้นฐาน repo, อัปเดต dependency แบบ patch/minor, ด่านตรวจในเครื่อง, ตัวเลือก browser, แก้ `fetch-assets.sh` บน macOS, branding
- นอกขอบเขต: GitHub Actions, อัปเกรด major (TypeScript 7, Vite 8, @types/node 26), วัด bench baseline ใหม่

## 3. ที่มา

- repo ใช้ `feat → develop → main` มาตั้งแต่ PR #1 แค่ไม่เคยเขียนไว้ งานนี้จดสิ่งที่ทำอยู่แล้ว ไม่ได้คิดขั้นตอนใหม่
- Playwright รับ `channel` ได้แค่ Chrome กับ Edge ส่วน Brave, Chromium และ Vivaldi ต้องส่ง `executablePath` เอง Firefox กับ WebKit ใช้ได้เฉพาะ build ที่ Playwright ติดตั้งให้ Safari ตัวจริงสั่งงานไม่ได้
- `find -printf` มีแค่ใน GNU find พอรันบน macOS (BSD find) ก็พัง
- build `20261116.pmtiles` ที่ baseline ใช้หายจาก build.protomaps.com แล้ว (HTTP 404) ทุกเครื่องใหม่จะได้ build ล่าสุดเสมอ

## 4. Functional requirements

| ID | ข้อกำหนด |
|---|---|
| FR-1 | `CONTRIBUTING.md` ระบุรูปแบบชื่อ branch `feat\|fix\|chore/<issue>-<slug>` แตกจาก `develop` รวมเข้า `develop` ผ่าน PR และ `develop` รวมเข้า `main` ตอนออก release |
| FR-2 | `main` และ `develop` ห้าม push ตรง ห้าม force push ห้ามลบ · ผล: GitHub ตอบ 403 เพราะ repo private บนแพ็กเกจฟรีไม่มี branch protection ทีมเลือกคง private ไว้ ข้อนี้จึงเป็นข้อตกลงใน CONTRIBUTING แทน |
| FR-3 | ลบ branch milestone บน remote เฉพาะที่ merge เข้า `main` แล้ว (ตรวจด้วย `git merge-base --is-ancestor` ก่อนลบ) |
| FR-4 | มี `LICENSE` แบบ MIT |
| FR-5 | มี `.github/CODEOWNERS` ระบุ `@ArtitSupar @th3r-dev @knorthronnakit` |
| FR-6 | มีแม่แบบ issue (bug, task) และแม่แบบ PR ที่มีช่องติ๊กผลด่านตรวจ |
| FR-7 | npm อัปเดตในช่วงที่ lockfile อนุญาต และ `maplibre-gl` ขยับเป็น 6.22.0 · Cargo อัปเดตตาม `cargo update` · major ที่ค้างจดไว้ใน PR |
| FR-8 | `bash scripts/check.sh setup` ตั้ง `core.hooksPath=.githooks` และ `.githooks/pre-push` รัน `bash scripts/check.sh test` ถ้าไม่ผ่าน push ก็ถูกยกเลิก |
| FR-9 | `tools/browser` เลือก browser ตามลำดับ `POLLEN_BROWSER` → Chrome → Edge → Brave/Chromium/Vivaldi ที่หาเจอในเครื่อง → Chromium ของ Playwright หาไม่เจอสักตัวต้องจบด้วยข้อความที่บอกว่าลองที่ไหนไปแล้วบ้าง |
| FR-10 | `POLLEN_BROWSER` รับได้ทั้งชื่อ channel (`chrome`, `msedge`), ชื่อ engine (`chromium`, `firefox`, `webkit`) และ path ของไฟล์โปรแกรม |
| FR-11 | smoke test, bench, compare และ convert-images ใช้ `tools/browser` ทุกตัว ผล bench บันทึกชื่อและรุ่น browser ที่ใช้จริง |
| FR-12 | `scripts/fetch-assets.sh` รันจบบน macOS และ Linux |
| FR-13 | `data/world.md` กับ `data/region.md` ตรงกับไฟล์ที่ดึงมาจริง |
| FR-14 | มี logo (`docs/brand/logo.svg`), favicon ของหน้าเว็บ, หัว README ที่มี logo กับ badge และ `docs/brand.md` บอกสีกับวิธีใช้ logo |

## 5. Non-functional requirements

- ไม่เพิ่ม dependency ใหม่
- ตัวเลือก browser ต้องไม่ช้าลงตอนเจอ Chrome (เช็กไฟล์ด้วย `fs.existsSync` ไม่ลอง launch ทีละตัว)

## 6. Assumptions

- ใช้ `develop` แทน `dev` ตามที่ repo ใช้อยู่ ไม่สร้าง branch `dev` ซ้ำ
- prefix `chore/` สำหรับงานดูแล repo ส่วน `feat/` กับ `fix/` ใช้ตามชนิดงาน
- ผู้ถือลิขสิทธิ์ใน LICENSE คือ "Daisy Technology" ตามชื่อ org
- การป้องกัน branch ไม่บังคับจำนวนคนอนุมัติ (ทีมเล็ก ถ้าบังคับ 1 คน งานจะค้างเวลาคนรีวิวไม่อยู่) แต่บังคับให้ผ่าน PR
- `--use-angle=d3d11` ส่งเฉพาะบน Windows เพราะเป็น flag ของ Direct3D
- ผล bench ที่วัดด้วย browser อื่นเทียบกับ baseline ของ Chrome ตรง ๆ ไม่ได้ จึงบันทึกชื่อ browser ไว้ในผลทุกครั้ง
- Council ทำในตัวหลักโดยไม่แตก subagent เพื่อคุมต้นทุน

## 7. เกณฑ์สำเร็จ

1. บนเครื่อง macOS ที่มีแค่ Brave `bash scripts/check.sh test` จบด้วย exit 0
2. `node tools/browser/test.mjs` ผ่านทุกกรณีของลำดับการเลือก browser
3. หลังได้รับอนุมัติ GitHub API รายงาน `main` และ `develop` ว่า protected และไม่มี branch milestone ที่ merge แล้วค้างอยู่

## 8. Council review

| มุมมอง | ข้อสังเกต | ผล |
|---|---|---|
| Contrarian | hook `pre-push` ที่รันทดสอบครบชุดช้า คนจะข้ามด้วย `--no-verify` | รับ: เขียนวิธีข้ามไว้ใน CONTRIBUTING ตรง ๆ ดีกว่าให้แอบข้าม |
| First principles | bench บน Brave ได้ตัวเลขคนละชุดกับ Chrome | รับ: บันทึกชื่อ browser ในผล (FR-11) ไม่วัด baseline ใหม่ |
| Expansionist | ควรมี GitHub Actions | ไม่รับ: ผู้ใช้เลือกด่านตรวจในเครื่องเท่านั้น |
| Outsider | `check.sh setup` แก้ git config ของเครื่องเงียบ ๆ | รับ: setup พิมพ์บอกทุกครั้งที่ตั้ง `core.hooksPath` |
| Executor | บังคับคนอนุมัติ 1 คนทำให้คนทำงานคนเดียวค้าง | รับ: บังคับแค่ PR ไม่บังคับจำนวนคนอนุมัติ |

ผล: เดินตามแผน เริ่มจากตัวเลือก browser เพราะด่านตรวจทุกตัวต้องใช้

## 9. Test matrix

| Test | ข้อกำหนด | กรณี | ผลที่คาด |
|---|---|---|---|
| T-1 | FR-9 | มี Chrome | เลือก channel `chrome` |
| T-2 | FR-9 | ไม่มี Chrome/Edge มี Brave | เลือก path ของ Brave |
| T-3 | FR-9 | ไม่มีอะไรเลย | ใช้ Chromium ของ Playwright |
| T-4 | FR-10 | `POLLEN_BROWSER=firefox` | engine `firefox` |
| T-5 | FR-10 | `POLLEN_BROWSER=/path/ที่ไม่มีจริง` | error บอก path |
| T-6 | FR-10 | `POLLEN_BROWSER=ค่าที่ไม่รู้จัก` | error บอกค่าที่รับได้ |
| T-7 | FR-9 | Windows มี Brave ใต้ `LOCALAPPDATA` | เลือก path นั้น |
| T-8 | FR-11, §7.1 | `check.sh test` บนเครื่องนี้ (Brave) | exit 0 |
| T-9 | FR-12 | `FORCE=1 bash scripts/fetch-assets.sh` บน macOS | exit 0, 772 ไฟล์ |
| T-10 | FR-8 | `git push` บน branch นี้ | hook รันด่านตรวจก่อน push |
| T-11 | FR-2, FR-3 | GitHub API หลังตั้งค่า | protected, ไม่มี branch milestone ค้าง |
| T-12 | FR-14 | smoke test | ไม่มี request favicon พังใน console |
