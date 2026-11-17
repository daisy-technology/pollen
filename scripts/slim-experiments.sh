#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."

cargo build --release --locked --offline -p pollen-cli
bin=target/release/pollen-cli
if [[ -f "$bin.exe" ]]; then bin="$bin.exe"; fi
node tools/slim/style-usage.mjs --check >&2
mkdir -p data/variants
usage=tools/slim/style-usage.tsv

size() { node -e 'console.log(require("node:fs").statSync(process.argv[1]).size)' "$1"; }
row() {
  node -e 'const [name,size,base]=process.argv.slice(1); console.log(`| ${name} | ${size} | ${(Number(size)*100/Number(base)).toFixed(2)} | ${Number(base)-Number(size)} |`)' "$1" "$2" "$3"
}
verify_attrs() {
  printf '%s\n===attrs===\n%s\n' "$1" "$2" | node --input-type=module -e '
    import {readFileSync} from "node:fs";
    const sections=readFileSync(0,"utf8").split("\n===attrs===\n");
    function counts(text) {
      const rows = text.split("\n").filter(l=>/^\| [^|]+ \| \d+ \| \d+ \| \d+ \| [\d.]+ \|$/.test(l));
      return new Map(rows.filter(l=>!l.startsWith("| รวม |")).map(l=>{const c=l.split("|").map(c=>c.trim()); return [c[1],c[3]];}));
    }
    const a=counts(sections[0]), b=counts(sections[1]);
    if (!a.size || a.size!==b.size || [...a].some(([k,v])=>b.get(k)!==v)) {
      console.error("จำนวน feature ต่อ layer ของ attrs ไม่เท่ากับไฟล์เดิม"); process.exit(1);
    }
  '
}

for source in world region; do
  input="data/$source.pmtiles"
  original=$(size "$input")
  original_layers=$("$bin" layers "$input")
  variants=(repack attrs layers slim)
  if [[ "$source" == world ]]; then variants+=(z5); else variants+=(z14 nobuildings nopois); fi
  sizes=()
  for variant in "${variants[@]}"; do
    output="data/variants/$source.$variant.pmtiles"
    options=()
    case "$variant" in
      attrs) options=(--keep-attrs-only "$usage") ;;
      layers) options=(--keep-layers-only "$usage") ;;
      slim) options=(--keep "$usage") ;;
      z5) options=(--maxzoom 5) ;;
      z14) options=(--maxzoom 14) ;;
      nobuildings) options=(--drop-layer buildings) ;;
      nopois) options=(--drop-layer pois) ;;
    esac
    "$bin" slim "$input" "$output" "${options[@]}"
    stats=$("$bin" stats "$output")
    if [[ "$stats" != *'— ตรง' || "$stats" == *'ไม่ตรง'* ]]; then
      printf 'ผล stats ไม่ตรง: %s\n%s\n' "$output" "$stats" >&2; exit 1
    fi
    bytes=$(size "$output")
    sizes+=("$bytes")
    if [[ "$variant" == repack ]]; then
      difference=$((bytes-original)); if ((difference<0)); then difference=$((-difference)); fi
      if ((difference*100>original*2)); then printf 'ขนาด repack ต่างจากเดิมเกิน 2%%: %s\n' "$source" >&2; exit 1; fi
    elif [[ "$variant" == attrs ]]; then
      verify_attrs "$original_layers" "$("$bin" layers "$output")"
    fi
    printf 'ตรวจ %s: ตรง\n' "$output" >&2
  done
  printf '\n%s\n\n' "$source"
  printf '| variant | ขนาดไฟล์ (byte) | เทียบไฟล์เดิม (%%) | ลดลง (byte) |\n| --- | ---: | ---: | ---: |\n'
  row original "$original" "$original"
  for i in "${!variants[@]}"; do row "${variants[$i]}" "${sizes[$i]}" "$original"; done
done
printf '\n'
"$bin" layers data/variants/world.slim.pmtiles
printf '\n'
"$bin" layers data/variants/region.slim.pmtiles
rm -f -- data/variants/world.repack.pmtiles data/variants/world.attrs.pmtiles data/variants/world.layers.pmtiles \
  data/variants/region.repack.pmtiles data/variants/region.attrs.pmtiles data/variants/region.layers.pmtiles data/variants/region.nopois.pmtiles
