# SRS: map style and OpenStreetMap data

Status: approved 22 December 2026. Part 1 is issue #24, part 2 is issue #25.

## 1. Purpose

The map uses the stock Protomaps `light` style. It is hard to read, puts English above Thai, and leaves out places people look for, such as temples and hospitals. Most of the fix is style work on data already in the files. The one data gap is that roads and labels disappear outside Bangkok above zoom 7.

## 2. What was measured

Build `20261216`, `@protomaps/basemaps` 5.7.2. POI counts come from the zoom 15 tiles of `region.pmtiles`; features near tile edges are counted more than once, so read them as proportions.

| Problem | Evidence | Cause |
|---|---|---|
| English is drawn above Thai | All 50,076 road names in Thai script lack `name:th` | The tiles keep the Thai name in `name`. The style looks for `name:th`, falls back to `name:en`, then adds `name` below |
| Useful places are missing | The style draws 26,628 of 110,632 POIs. Named places left out include 1,302 hotels, 1,231 places of worship, 785 banks and 261 hospitals | The style has a fixed list of kinds, and the sprite has no icons for the others |
| Labels are faint | Contrast on land: districts 2.43, roads 2.52 to 2.59, countries 1.90, provinces 1.58. Ocean label on water: 2.09 | Stock colors |
| Main roads don't stand out | Highways, major roads and many minor roads are all `#ffffff` | Stock colors |
| Bangkok sits in a visible box at zoom 8 | Roads and labels stop at its edge | The Bangkok file ends there, and `main.ts` turns off world lines and labels at zoom 7 |

A throwaway prototype applied the label, color and POI changes to the running app. Three results shape this plan:

- Thai-first labels and road colors work with the current files.
- Added POI kinds come out nearly invisible unless they also get a color and an icon.
- Hiding the Bangkok land layer does not remove the box. It needs data.

## 3. Scope

In scope: colors, label order, ten more POI kinds with icons, and a Thailand file for zoom 7 to 10.

Out of scope: dark mode, 3D buildings (only 28,848 of 598,789 building features have a height), POI search or popups, live OpenStreetMap or Overpass queries, and restyling the buttons.

## 4. Requirements

### Part 1: style, no new map data

| ID | Requirement |
|---|---|
| FR-1 | Names in Thai script show Thai first, with English below at 80% size. If English is missing or identical, only one line shows. Names along roads and rivers show Thai only |
| FR-2 | Names in other scripts keep today's behavior |
| FR-3 | Highways, major roads and minor roads have three different fill colors |
| FR-4 | Text colors reach 4.5:1 against land, and ocean labels reach 4.5:1 against water |
| FR-5 | The map also shows `place_of_worship`, `hospital`, `clinic`, `pharmacy`, `hotel`, `mall`, `marketplace`, `bank`, `fuel` and `police`, each with an icon and a text color |
| FR-6 | The app and `tools/slim/style-usage.mjs` build the style from one shared module, so slimming cannot remove data the map uses |

### Part 2: Thailand file

| ID | Requirement |
|---|---|
| FR-7 | `thailand.pmtiles` covers 97.3,5.6 to 105.7,20.5 at zoom 7 to 10. World draws below 7, Thailand 7 to 10, Bangkok from 11. A swapped-in city outside Thailand still draws from 7 |
| FR-8 | At zoom 8, roads and labels continue past the old Bangkok edge |
| FR-9 | Without `thailand.pmtiles`, the map behaves as it does after Part 1 |
| FR-10 | The offline cache, the storage notice and `publish-site.sh` include the new file |

### Limits

- No new dependency, and no network request outside the app's own origin.
- Part 1 adds no map data. Part 2 adds about 22 MB, which moves the published total from under 100 MB to under 110 MB.
- Every published file stays under GitHub's 100 MB limit.

Thailand file sizes, from `pmtiles extract --dry-run`:

| Max zoom | Size |
|---:|---:|
| 9 | 9.6 MB |
| **10** | **22 MB** |
| 11 | 44 MB |
| 12 | 116 MB, over GitHub's limit |

## 5. Steps

| # | Change | Files | Done when |
|---|---|---|---|
| 1 | Move style building into a shared module with no visual change | new `apps/web/src/map-style.mjs` and `.d.ts`, `main.ts`, `tools/slim/style-usage.mjs` | `style-usage.mjs --check` passes; old and new style JSON are identical |
| 2 | Thai-first labels | `map-style.mjs` | T-1 to T-3 |
| 3 | Colors | `map-style.mjs`, `docs/brand.md`, `docs/brand.th.md` | T-4, T-5 |
| 4 | Ten POI kinds and their icons | `map-style.mjs`, `main.ts`, new `apps/web/src/icons/` | T-6, T-7 |
| 5 | Regenerate `style-usage.tsv`, retake site screenshots, open PR 1 | `tools/slim/`, `site/img/` | `check.sh test` passes |
| 6 | Thailand file, open PR 2 | new `scripts/fetch-thailand.sh`, `main.ts`, `map-style.mjs`, `vite.config.ts`, `publish-site.sh`, `style-usage.mjs`, smoke test, READMEs | T-8 to T-10 |

`fetch-thailand.sh` is a small wrapper around `fetch-world.sh`, like `fetch-region.sh`.

Starting colors, already tried in the prototype: land `#f4f1ea`, water `#a9d3e6`, highway `#f7cf5a`, major road `#fdeab0`, minor road `#ffffff`, city label `#1f2a33`. The highway yellow is a lighter version of the brand color. Province, ocean, house-number and most POI text colors were still below 4.5:1 and must be darkened in step 3.

## 6. Tests

Style tests go in `apps/web/tests/map-style.mjs` and run from `check.sh test`. Map tests extend `smoke.mjs`.

| Test | Covers | Check |
|---|---|---|
| T-1 | FR-1 | At Bangkok zoom 13, the city label starts with กรุงเทพมหานคร and Bangkok follows |
| T-2 | FR-1 | A Thai name with missing or identical English gives one line |
| T-3 | FR-2 | A Khmer and a Latin name give the same text as the stock style |
| T-4 | FR-3 | The three road colors differ |
| T-5 | FR-4 | Every text color in the palette reaches 4.5:1 |
| T-6 | FR-5 | Every drawn POI kind has an icon and a color |
| T-7 | FR-5 | At 100.4945,13.75 zoom 15, a place of worship is rendered |
| T-8 | FR-8 | At zoom 8, a road and a label are rendered at Chiang Mai |
| T-9 | FR-7 | Bangkok at zoom 9 and 12 renders lines and labels from one source only |
| T-10 | FR-9 | With `thailand.pmtiles` returning 404, the map loads without page errors |

Also check by eye at zoom 5, 8, 12, 15 and 16.5. Run `check.sh bench` before and after each part on the same machine; the committed baseline came from a different Windows machine.

## 7. Risks

- **POI crowding:** ten more kinds compete with restaurants for space. `min_zoom` in the data already delays most banks and hotels to zoom 15 or 16. If hospitals or temples still lose out, give them a higher symbol priority.
- **Curved road labels:** two-line Thai labels on bends had uneven spacing, so names along roads and rivers show Thai only. English road names are no longer shown where a Thai name exists.
- **Province labels:** their text depends on zoom, so the shared label rule breaks them. They need a rule of their own.
- **Outside Bangkok above zoom 10:** roads and labels still stop there. Part 2 moves the limit from zoom 7 to zoom 11; it does not remove it.

## 8. Assumptions

- Labels are Thai-first everywhere, including the map embedded in the English showcase page. English stays on the second line.
- Places of worship share one neutral icon, because the data mixes Buddhist, Chinese, Hindu, Muslim and Christian sites.
- Work is stacked on the #22 branch, since both change `main.ts` and the site screenshots. #22 merges first.
- Each part gets its own issue and branch from `develop`, as `CONTRIBUTING.md` requires.
