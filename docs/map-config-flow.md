# Map config: runtime flow

`apps/web/src/map.config.json` holds every choice about the map. Zoom ranges and areas are not in it, because each `.pmtiles` file already states its own.

```mermaid
flowchart TD
  A[map.config.json] --> B[Check every file in maps]
  B --> C{File exists and is valid?}
  C -- no, required --> D[Stop and show which file to fetch or replace]
  C -- no, optional --> E[Skip it and name it in the notice]
  C -- yes --> F[Read zoom range and bounds from its header]
  F --> G{Inside a coarser map?}
  G -- yes --> H[Start drawing one zoom after the coarser map ends]
  G -- no --> I[Start at its own min zoom]
  H --> J{Does a finer map overlap it?}
  I --> J
  J -- yes --> K[Lines and names stop where the finer map starts]
  J -- no --> L[Lines and names keep going]
  K --> M[Build sources, layers and one button per map]
  L --> M
  A --> N[Font files, colors, places and icons] --> M
```

## Where values come from

| Value | Source | Override |
|---|---|---|
| Map files, names, start views | `maps` | `POLLEN_<ID>_FILE` for the dev server; without `view`, the button fits the file's bounds |
| Zoom ranges and areas | Header of each `.pmtiles` file | none |
| Font files and the characters they cover | `font` | none |
| Colors, places, icons, label language | `colors`, `pois`, `icons`, `lang` | none |
| Cache limit, max zoom | `cacheMaxMB`, `maxZoom` | none |

Noto Sans draws every character outside `font.unicodeRange`, such as Khmer or Chinese.

## Add a city

```bash
OUTPUT_NAME=chiangmai BBOX=98.90,18.70,99.05,18.85 MAXZOOM=14 bash scripts/fetch-region.sh
```

Then add one entry to `maps`:

```json
{ "id": "chiangmai", "label": { "th": "เชียงใหม่", "en": "Chiang Mai" } }
```

## Change the font

Edit `font`, then run `bash scripts/fetch-assets.sh`. The font needs a file for each of the three Noto Sans names in `faces`.

## Cases

| Input | Expected |
|---|---|
| World 0–6, Thailand 7–10, Bangkok 7–15 | Lines and names come from world below 7, Thailand 7 to 10, Bangkok from 11 |
| Thailand missing | Bangkok starts at 7 |
| City outside Thailand | Starts at its own min zoom |
| Two cities that don't overlap | Neither cuts off the other's names |
| World cut at zoom 5, Thailand from 7 | World names keep going until Thailand starts |
| World only | World names keep going past zoom 7 |
| Maps listed in any order | Same result |
| Required file missing or damaged | Map stops with a message |
| Optional file missing or damaged | Map works, notice names the file |
