<p align="center"><img src="docs/brand/logo.svg" width="96" alt="pollen logo"></p>

# pollen

[![License: MIT](https://img.shields.io/badge/license-MIT-0078a8)](LICENSE) ![Node 22+](https://img.shields.io/badge/node-22%2B-1F2A33) ![Rust 1.88+](https://img.shields.io/badge/rust-1.88%2B-1F2A33) ![Map data: ODbL](https://img.shields.io/badge/map%20data-ODbL-F2B705)

[ภาษาไทย](README.md) · English

A world map built on OpenStreetMap data, designed to open fast and take little storage.

- Project plan: [docs/PLAN.md](docs/PLAN.md) (Thai)
- Status: M0–M3 are done (a world overview map plus detailed Bangkok with Thai labels · `pollen-cli` measures tile sizes and strips unused attributes · offline cache `pollen-cache` with a clear-cache button and full offline tests). Measurements and guides: [docs/measurements.md](docs/measurements.md), [docs/slim-compare.md](docs/slim-compare.md), [docs/perf-baseline.md](docs/perf-baseline.md) and [docs/offline-cache.md](docs/offline-cache.md) (Thai)
- Fresh machine: `bash scripts/fetch-world.sh`, then `bash scripts/fetch-region.sh`, then `bash scripts/check.sh setup` (checks Node/npm/Cargo, installs dependencies, fetches glyphs and sprites)
- Check and run: `bash scripts/check.sh all` (build + test + bench), `bash scripts/check.sh test` (Rust + cache tests + typecheck + smoke test), `bash scripts/check.sh dev` (dev server) · needs Node 22+, Rust stable 1.88+ and one Chromium-family browser (Chrome, Edge, Brave, Chromium, Vivaldi) or Playwright's Chromium
- The name: pollen is tiny but travels the whole world, which is the goal here (store little, see the whole world)
- Contributing: [CONTRIBUTING.en.md](CONTRIBUTING.en.md) · License: [MIT](LICENSE) (code only; map data is OpenStreetMap ODbL)

Code, tests and user-facing text are written in Thai first. English docs cover the README, contributing guide and brand guide.
