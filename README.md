<p align="center"><img src="docs/brand/logo.svg" width="96" alt="pollen logo"></p>

# pollen

[![License: MIT](https://img.shields.io/badge/license-MIT-0078a8)](LICENSE) ![Node 22+](https://img.shields.io/badge/node-22%2B-1F2A33) ![Rust 1.88+](https://img.shields.io/badge/rust-1.88%2B-1F2A33) ![Map data: ODbL](https://img.shields.io/badge/map%20data-ODbL-F2B705)

English · [ภาษาไทย](README.th.md) · **[Live map and use cases](https://daisy-technology.github.io/pollen/)**

A world map from OpenStreetMap that opens fast, works offline and fits in under 110 MB.

pollen keeps a low-detail map of the whole world on disk (about 43 MB, zoom 0–6) and adds full detail only for the area you need (Bangkok, about 45 MB, up to zoom 15). The web app is MapLibre GL JS reading PMTiles files. The Rust CLI measures those files and strips what the map style never draws. Map labels and the interface are in Thai.

Measured on the M3 baseline ([docs/perf-baseline.md](docs/perf-baseline.md)): the world view is ready in about 1.6–1.8 s on a cold start, a jump to Bangkok settles in about 1 s, and panning holds 60 fps with no janky frames.

## Use cases

### 1. A world map that keeps working offline

Tiles you've viewed are cached in IndexedDB (capped at 100 MB). If the network drops, the map reloads from the cache. The smoke test checks this every run by blocking the `.pmtiles` requests and reloading.

```bash
bash scripts/check.sh dev
```

Open the URL it prints, move around, then go offline and reload. The status line shows how much is stored: `ภาพรวมโลก 43.1 MB · ประเทศไทย 20.9 MB · กรุงเทพฯ 45.5 MB · แคช 0.2 MB` (world overview · Thailand · Bangkok · cache). The `ล้างแคช` button clears the cache.

### 2. Full detail for a different area

`fetch-region.sh` cuts any bounding box out of the latest Protomaps planet build. It reads only the byte ranges it needs, so it never downloads the whole planet. This Chiang Mai example takes about 20 s and comes to 2.9 MB:

```bash
OUTPUT_NAME=chiangmai BBOX=98.90,18.70,99.05,18.85 MAXZOOM=14 bash scripts/fetch-region.sh
POLLEN_REGION_FILE=data/chiangmai.pmtiles bash scripts/check.sh dev
```

The app's `กรุงเทพฯ` (Bangkok) button still flies to Bangkok, so pan to your area yourself.

### 3. See what's taking up space in a PMTiles file

```bash
cargo run --release -p pollen-cli -- stats data/world.pmtiles
cargo run --release -p pollen-cli -- layers data/region.pmtiles
```

`stats` reports bytes, tile count and duplicate tiles per zoom. `layers` reports features and bytes per layer. In the current data, `landuse` is the largest layer worldwide and `roads` is the largest in Bangkok.

### 4. Shrink a file without changing how the map looks

```bash
cargo run --release -p pollen-cli -- slim data/world.pmtiles data/world.slim.pmtiles --keep tools/slim/style-usage.tsv
```

This drops every attribute the style never reads: 45.19 MB becomes 41.00 MB (−9.3%) and screenshots stay pixel-identical. Other options: `--drop-layer <name>` and `--maxzoom <z>`. Lowering the max zoom saves the most, about 66% for the world at zoom 5, but the map loses detail. [docs/slim-compare.md](docs/slim-compare.md) has the side-by-side screenshots.

### 5. Check whether a change made the map slower

```bash
bash scripts/check.sh bench
BENCH_LABEL=slim POLLEN_WORLD_FILE=data/world.slim.pmtiles bash scripts/check.sh bench
```

The bench measures cold start, the jump to Bangkok and frame times against `bench/baseline.json`, then writes a result to `bench/results/`. Only compare runs from the same browser. Every result records the browser it ran in.

## Install

Needs Node 22+, Rust stable 1.88+, and one Chromium-family browser (Chrome, Edge, Brave, Chromium or Vivaldi), or Playwright's own Chromium.

```bash
bash scripts/fetch-world.sh
bash scripts/fetch-thailand.sh
bash scripts/fetch-region.sh
bash scripts/check.sh setup
bash scripts/check.sh test
```

`setup` installs npm packages from the lockfile, downloads the glyphs and sprites (about 11 MB), and turns on the pre-push hook. The three fetch steps download about 110 MB.

## Commands

| Command | What it does |
|---|---|
| `bash scripts/check.sh dev` | Dev server |
| `bash scripts/check.sh test` | Rust tests, cache tests, browser-picker tests, typecheck, smoke test (also runs on every `git push`) |
| `bash scripts/check.sh build` | Rust and web builds |
| `bash scripts/check.sh bench` | Speed benchmark |
| `bash scripts/check.sh all` | Build, test and bench |

## Configuration

The font, colors, places and list of maps live in [`apps/web/src/map.config.json`](apps/web/src/map.config.json). [Map config](docs/map-config-flow.md) shows how to add a city or change the font without touching code.

| Variable | Used by | Default |
|---|---|---|
| `BBOX`, `MINZOOM`, `MAXZOOM`, `OUTPUT_NAME` | `fetch-region.sh` | Bangkok `100.30,13.45,100.95,14.05`, zoom 7–15, `region` |
| `PMTILES_BUILD`, `FORCE=1` | `fetch-world.sh`, `fetch-thailand.sh`, `fetch-region.sh` | Latest build; skip if the file exists |
| `POLLEN_WORLD_FILE`, `POLLEN_THAILAND_FILE`, `POLLEN_REGION_FILE` | Dev server, smoke test, bench | `data/world.pmtiles`, `data/thailand.pmtiles`, `data/region.pmtiles` |
| `POLLEN_BROWSER` | Smoke test, bench, compare | First browser found: Chrome, Edge, Brave, Chromium, Vivaldi, then Playwright's Chromium. Also accepts `firefox`, `webkit` or a path |
| `RUNS`, `BENCH_LABEL` | Bench | `5` runs, no label |

## Things to know

- **Protomaps removes old builds.** The build behind the recorded baseline (`20261116`) now returns 404, so a fresh setup always gets the latest one. `data/world.md`, `data/thailand.md` and `data/region.md` record what you actually downloaded.
- **The baseline was measured in Chrome.** A bench run in Brave or Firefox gives numbers you can't compare with it.
- **Keep the © OpenStreetMap credit on the map.** The data is ODbL, and the attribution must stay visible.

## Project layout

```text
apps/web/            MapLibre web app, smoke test
crates/pollen-cli/   stats, layers and slim for PMTiles
tools/cache/         pollen-cache: offline tile cache (IndexedDB or memory)
tools/browser/       picks the test browser
tools/perf/          bench and screenshot compare
scripts/             fetch, check, merge-pr, publish-site
site/                showcase page for GitHub Pages
data/                map files (not in git) and where they came from
docs/                plan, measurements, guides (Thai)
```

## Status

M0–M3 are done: world overview, detailed Bangkok with Thai labels, the size tools and the offline cache. The plan and per-milestone results are in [docs/PLAN.md](docs/PLAN.md), [docs/measurements.md](docs/measurements.md) and [docs/offline-cache.md](docs/offline-cache.md). These are in Thai.

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md): branches, how to merge, the local test gate and which browser the tests use.

## License

Code is [MIT](LICENSE). Map data is © OpenStreetMap contributors under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/).
