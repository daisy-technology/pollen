# ร่วมพัฒนา pollen

[English](CONTRIBUTING.md) · ภาษาไทย

## Branch

| Branch | ใช้ทำอะไร | รวมเข้าที่ไหน |
|---|---|---|
| `main` | โค้ดที่ออก release แล้ว | รับจาก `develop` เท่านั้น |
| `develop` | งานที่ผ่านการตรวจ รอออก release | รับจาก branch งานผ่าน PR |
| `feat/<issue>-<slug>` | ความสามารถใหม่ | `develop` |
| `fix/<issue>-<slug>` | แก้บั๊ก | `develop` |
| `chore/<issue>-<slug>` | ดูแล repo, dependency, เอกสาร | `develop` |

ตัวอย่าง `feat/12-route-preview` · `<issue>` คือเลข issue บน GitHub ส่วน `<slug>` เป็นภาษาอังกฤษตัวเล็กคั่นด้วย `-`

ขั้นตอน:

1. เปิด issue ก่อน (มีแม่แบบ Bug กับ Task ให้เลือก)
2. แตก branch จาก `develop` ล่าสุด `git switch -c feat/12-route-preview origin/develop`
3. commit ตาม [Conventional Commits](https://www.conventionalcommits.org/) เช่น `feat(web): ...`, `fix(cache): ...`
4. เปิด PR เข้า `develop` พร้อมเขียน `Closes #12` ในเนื้อ PR · GitHub ปิด issue ให้ตอนงานไปถึง `main`
5. พอพร้อมออก release ค่อยเปิด PR จาก `develop` เข้า `main` ตั้งชื่อ PR เป็น `release: <สรุปสั้น ๆ>` เพราะชื่อ PR จะเป็นชื่อ commit บน `main`
6. merge ด้วย `bash scripts/merge-pr.sh <เลข PR>` เสมอ (ดูหัวข้อถัดไป)

ห้าม push ตรงเข้า `main` กับ `develop` ห้าม force push และห้ามลบ ทุกอย่างต้องผ่าน PR GitHub บังคับข้อนี้ด้วย branch protection แต่ไม่บังคับจำนวนคนอนุมัติ ทำงานคนเดียวก็ไม่ค้าง · branch งานที่ merge แล้วลบทิ้งได้เลย

## วิธี merge

| PR | วิธี | ผล |
|---|---|---|
| branch งาน → `develop` | rebase merge | commit ของงานต่อท้าย `develop` ทีละตัว ประวัติเป็นเส้นตรง แล้ว branch งานถูกลบ |
| `develop` → `main` | squash merge | หนึ่ง release เป็นหนึ่ง commit บน `main` |

ใน repo ปิด merge commit ไว้ เหลือแค่ squash กับ rebase แต่ GitHub แยกวิธีตาม branch ให้ไม่ได้ (ต้องใช้ ruleset ซึ่งแพ็กเกจฟรีไม่มี) `scripts/merge-pr.sh` จึงเลือกวิธีให้ตาม branch ปลายทาง และไม่ยอม merge PR เข้า `main` ที่ไม่ได้มาจาก `develop` · ลองดูก่อนได้ด้วย `--dry-run`

หลัง squash เข้า `main` แล้ว `develop` กับ `main` จะมีประวัติคนละสาย ถ้าปล่อยไว้ PR release รอบหน้าจะลากของเก่ามาด้วยและชนกัน script จึงย้าย `develop` ไปที่ `main` ให้ทันที (force push ครั้งเดียวที่ยอมให้ทำกับ `develop`) แต่ย้ายเฉพาะตอนที่ไฟล์ของทั้งสอง branch ตรงกันทุกไฟล์ งานจึงไม่หาย branch protection ห้าม force push ทุกคนรวมถึง admin ด้วย script จึงปลดข้อห้ามนี้บน `develop` เฉพาะตอน push ครั้งนี้แล้วตั้งกลับทันที ต่อให้ push พังก็ตั้งกลับ การแก้ protection ต้องใช้สิทธิ์ admin การ release เข้า `main` จึงต้องให้ admin ทำ script ตรวจสิทธิ์ให้ก่อน squash

ระหว่างที่ PR release เปิดอยู่ อย่า merge อะไรเข้า `develop` ถ้าเผลอไปแล้ว script จะหยุดและไม่แตะ `develop` ให้ย้ายงานส่วนที่เกินมาไปต่อบน `main` เอง

```bash
git fetch origin
release_head=$(gh pr view <เลข PR release> --json headRefOid -q .headRefOid)
git switch develop && git reset --hard origin/develop
git rebase --onto origin/main "$release_head"
git push --force-with-lease origin develop
```

## หน้าเว็บโชว์เคส

หน้า <https://daisy-technology.github.io/pollen/> อยู่ใน `site/` มี `index.html` ภาษาอังกฤษ `th/index.html` ภาษาไทย stylesheet กับ script อย่างละไฟล์ และรูป ไม่ต้อง build ถ้าแก้หน้าหนึ่งให้แก้อีกหน้าด้วย ส่วนแผนที่สดที่ฝังอยู่ในหน้าคือแอปตัวจริง script จะ build `apps/web` แล้วส่งขึ้นไปพร้อม `data/world.pmtiles`, `data/thailand.pmtiles`, `data/region.pmtiles` และ glyph กับ sprite ใต้ `demo/` (รวมราว 120 MB และ GitHub ไม่รับไฟล์เดี่ยวที่เกิน 100 MB) แก้ผ่าน PR ตามปกติ แล้วค่อย publish จาก `develop` หรือ `main` ที่อัปเดตแล้ว

```bash
bash scripts/publish-site.sh --dry-run
bash scripts/publish-site.sh
```

script คัด `site/` ไปเป็น commit ใหม่บน branch `gh-pages` แล้ว force push ทับ `gh-pages` จึงไม่สะสมประวัติ ถ้า `site/` ยังมีของที่ไม่ได้ commit script จะไม่ยอมทำงาน

## ด่านตรวจในเครื่อง

repo นี้ไม่มี CI บน GitHub ด่านตรวจอยู่ในเครื่องของคนทำ

- `bash scripts/check.sh setup` ตั้ง `core.hooksPath=.githooks` ให้ พอ `git push` hook ก็รัน `bash scripts/check.sh test` ก่อนเสมอ ไม่ผ่านก็ไม่ push
- รีบจริง ๆ ข้ามได้ด้วย `git push --no-verify` แต่ต้องรันเองและติ๊กผลใน PR ก่อนขอรีวิว
- งานที่แตะความเร็วหรือขนาดไฟล์ รัน `bash scripts/check.sh bench` เพิ่มแล้วแนบผล

## Browser สำหรับทดสอบ

smoke test, bench และ compare เลือก browser เองตามลำดับนี้

1. ค่า `POLLEN_BROWSER` ถ้าตั้งไว้
2. Google Chrome, Microsoft Edge, Brave, Chromium, Vivaldi ตัวแรกที่หาเจอในเครื่อง
3. Chromium ของ Playwright (`cd apps/web && npx playwright-core install chromium`)

`POLLEN_BROWSER` รับได้สามแบบ

| ค่า | ผล |
|---|---|
| `chrome`, `msedge` | ใช้ channel ของ Playwright |
| `chromium`, `firefox`, `webkit` | ใช้ browser ที่ Playwright ติดตั้งให้ (`npx playwright-core install firefox`) |
| path ของไฟล์โปรแกรม | ใช้ browser ตระกูล Chromium ตัวนั้น |

Safari ตัวจริงสั่งงานจาก Playwright ไม่ได้ ใช้ `webkit` แทน · ผล bench ที่วัดคนละ browser เทียบกันตรง ๆ ไม่ได้ ผลทุกไฟล์จึงบันทึกชื่อ browser ไว้ใน `environment.browser`

## Dependency

- patch กับ minor อัปเดตได้ใน PR `chore/` ทั่วไป (`npm update` ใน `apps/web`, `cargo update` ที่ root) แล้วรันด่านตรวจให้ผ่าน
- major เปิด issue แยกทีละตัว เพราะแต่ละตัวพังได้คนละแบบ
- `maplibre-gl`, `pmtiles` และ crate ที่ปักรุ่นด้วย `=` ขยับเมื่อมีเหตุผล และเขียนเหตุผลไว้ใน PR

## ภาษา

เอกสารสำหรับผู้ร่วมพัฒนาใช้ภาษาอังกฤษเป็นหลัก ได้แก่ `README.md`, `CONTRIBUTING.md` และ `docs/brand.md` แต่ละไฟล์มีฉบับไทย `.th.md` วางคู่กัน แก้ฉบับไหนก็แก้อีกฉบับใน PR เดียวกัน ส่วนหน้าจอแอป ชื่อบนแผนที่ และแผนกับผลวัดใต้ `docs/` ยังเป็นภาษาไทย issue, PR และ commit เขียนไทยหรืออังกฤษก็ได้

## สัญญาอนุญาต

โค้ดใช้ [MIT](LICENSE) ข้อมูลแผนที่มาจาก OpenStreetMap ใช้ [ODbL](https://opendatacommons.org/licenses/odbl/1-0/) และต้องแสดง © OpenStreetMap บนแผนที่เสมอ
