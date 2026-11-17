use super::{field, load_entries, varint, zoom_range};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;
use pmtiles::{Compression, PmTilesWriter, TileId, TileType, MAX_ZOOM};

#[derive(Debug)]
struct Usage {
    min: f64,
    max: f64,
    keys: HashSet<String>,
}

fn parse_usage(text: &str) -> Result<HashMap<String, Usage>, String> {
    let mut result = HashMap::new();
    for (i, line) in text.lines().enumerate() {
        let cols: Vec<_> = line.split('\t').collect();
        let bad = || format!("TSV บรรทัด {} ไม่ถูกต้อง", i + 1);
        if cols.len() != 4 || cols[0].is_empty() { return Err(bad()); }
        let min: f64 = cols[1].parse().map_err(|_| bad())?;
        let max: f64 = cols[2].parse().map_err(|_| bad())?;
        if !min.is_finite() || !max.is_finite() || min < 0.0 || max < min || max > 31.0 {
            return Err(bad());
        }
        let keys = cols[3].split(',').filter(|s| !s.is_empty()).map(str::to_owned).collect();
        if result.insert(cols[0].to_owned(), Usage { min, max, keys }).is_some() {
            return Err(format!("TSV มี layer ซ้ำ: {}", cols[0]));
        }
    }
    Ok(result)
}

#[derive(Default)]
struct Options {
    usage: Option<HashMap<String, Usage>>,
    attrs: bool,
    layers: bool,
    drop: HashSet<String>,
    maxzoom: Option<u8>,
}

impl Options {
    fn parse(args: &[String]) -> Result<Self, String> {
        let mut result = Self::default();
        let mut args = args.iter();
        while let Some(flag) = args.next() {
            let value = args.next().ok_or_else(|| format!("ตัวเลือก {flag} ต้องมีค่า"))?;
            match flag.as_str() {
                "--keep" | "--keep-attrs-only" | "--keep-layers-only" => {
                    if result.usage.is_some() { return Err("เลือก --keep ได้เพียงรูปแบบเดียว".into()); }
                    let text = fs::read_to_string(value).map_err(|e| format!("อ่าน TSV ไม่สำเร็จ: {e}"))?;
                    result.usage = Some(parse_usage(&text)?);
                    result.attrs = flag != "--keep-layers-only";
                    result.layers = flag != "--keep-attrs-only";
                }
                "--drop-layer" => { result.drop.insert(value.clone()); }
                "--maxzoom" => {
                    let zoom: u8 = value.parse().map_err(|_| "maxzoom ต้องเป็นจำนวนเต็ม")?;
                    if zoom > MAX_ZOOM { return Err(format!("maxzoom ต้องไม่เกิน {MAX_ZOOM}")); }
                    result.maxzoom = Some(zoom);
                }
                _ => return Err(format!("ไม่รู้จักตัวเลือก {flag}")),
            }
        }
        Ok(result)
    }
}

struct Field<'a> {
    number: u64,
    wire: u8,
    value: &'a [u8],
    raw: &'a [u8],
}

fn fields(mut input: &[u8]) -> Result<Vec<Field<'_>>, String> {
    let mut result = Vec::new();
    while !input.is_empty() {
        let before = input;
        let (number, wire, value) = field(&mut input)?;
        result.push(Field { number, wire, value, raw: &before[..before.len() - input.len()] });
    }
    Ok(result)
}

fn put_varint(mut value: u64, out: &mut Vec<u8>) {
    while value >= 128 { out.push((value as u8 & 127) | 128); value >>= 7; }
    out.push(value as u8);
}

fn put_bytes(number: u64, bytes: &[u8], out: &mut Vec<u8>) {
    put_varint(number << 3 | 2, out);
    put_varint(bytes.len() as u64, out);
    out.extend(bytes);
}

fn tags(feature: &[Field<'_>], nkeys: usize, nvalues: usize) -> Result<Vec<(usize, usize)>, String> {
    let mut indices = Vec::new();
    for f in feature.iter().filter(|f| f.number == 2) {
        if f.wire != 2 { return Err("ข้อมูล MVT เสีย: tags ต้องเป็น packed uint32".into()); }
        let mut input = f.value;
        while !input.is_empty() {
            let index = varint(&mut input)?;
            if index > u64::from(u32::MAX) { return Err("ข้อมูล MVT เสีย: index เกิน uint32".into()); }
            indices.push(index as usize);
        }
    }
    if indices.len() % 2 != 0 { return Err("ข้อมูล MVT เสีย: tags เป็นจำนวนคี่".into()); }
    indices.chunks_exact(2).map(|p| {
        if p[0] >= nkeys || p[1] >= nvalues { Err("ข้อมูล MVT เสีย: index เกินตาราง".into()) }
        else { Ok((p[0], p[1])) }
    }).collect()
}

fn compact_layer(input: &[u8], keys_to_keep: Option<&HashSet<String>>) -> Result<(String, Vec<u8>), String> {
    let parts = fields(input)?;
    let mut name = None;
    let mut keys = Vec::new();
    let mut values = Vec::new();
    let mut features = Vec::new();
    for f in &parts {
        if matches!(f.number, 1..=4) && f.wire != 2 {
            return Err("ข้อมูล MVT เสีย: name/features/keys/values ต้องเป็น length-delimited".into());
        }
        match f.number {
            1 => name = Some(std::str::from_utf8(f.value).map_err(|_| "ข้อมูล MVT เสีย: ชื่อ layer ไม่ใช่ UTF-8")?.to_owned()),
            2 => features.push(fields(f.value)?),
            3 => keys.push(std::str::from_utf8(f.value).map_err(|_| "ข้อมูล MVT เสีย: key ไม่ใช่ UTF-8")?),
            4 => { fields(f.value)?; values.push(f); }
            _ => {}
        }
    }
    let name = name.ok_or("ข้อมูล MVT เสีย: layer ไม่มี name")?;
    let pairs: Vec<_> = features.iter().map(|f| tags(f, keys.len(), values.len())).collect::<Result<_, _>>()?;
    let Some(keep) = keys_to_keep.filter(|keys| !keys.contains("*")) else {
        return Ok((name, input.to_vec()));
    };
    let mut key_map = vec![None; keys.len()];
    let mut value_map = vec![None; values.len()];
    for feature in &pairs {
        for &(k, v) in feature {
            if keep.contains(keys[k]) { key_map[k] = Some(0); value_map[v] = Some(0); }
        }
    }
    let mut next = 0;
    for k in key_map.iter_mut().flatten() { *k = next; next += 1; }
    next = 0;
    for v in value_map.iter_mut().flatten() { *v = next; next += 1; }
    let mut output = Vec::new();
    let (mut feature_index, mut key_index, mut value_index) = (0, 0, 0);
    for f in &parts {
        match f.number {
            2 => {
                let mut packed = Vec::new();
                for &(k, v) in &pairs[feature_index] {
                    if let (Some(k), Some(v)) = (key_map[k], value_map[v]) {
                        put_varint(k, &mut packed); put_varint(v, &mut packed);
                    }
                }
                let mut feature = Vec::new();
                let mut written = false;
                for part in &features[feature_index] {
                    if part.number == 2 {
                        if !written && !packed.is_empty() { put_bytes(2, &packed, &mut feature); }
                        written = true;
                    } else { feature.extend(part.raw); }
                }
                put_bytes(2, &feature, &mut output);
                feature_index += 1;
            }
            3 => {
                if key_map[key_index].is_some() { output.extend(f.raw); }
                key_index += 1;
            }
            4 => {
                if value_map[value_index].is_some() { output.extend(f.raw); }
                value_index += 1;
            }
            _ => output.extend(f.raw),
        }
    }
    Ok((name, output))
}

fn transform(input: &[u8], zoom: u8, top_zoom: u8, options: &Options) -> Result<Option<Vec<u8>>, String> {
    let mut output = Vec::new();
    let mut count = 0;
    for part in fields(input)? {
        if part.number != 3 { output.extend(part.raw); continue; }
        if part.wire != 2 { return Err("ข้อมูล MVT เสีย: layers ต้องเป็น length-delimited".into()); }
        let (name, _) = compact_layer(part.value, None)?;
        let usage = options.usage.as_ref().and_then(|u| u.get(&name));
        if options.drop.contains(&name) || (options.layers && usage.is_none_or(|u|
            (zoom != top_zoom && f64::from(zoom) < u.min.floor())
                || f64::from(zoom) >= u.max.ceil())) { continue; }
        let empty = HashSet::new();
        let keep = if options.attrs { Some(usage.map(|u| &u.keys).unwrap_or(&empty)) } else { None };
        let (_, layer) = compact_layer(part.value, keep)?;
        if layer == part.value { output.extend(part.raw); }
        else { put_bytes(3, &layer, &mut output); }
        count += 1;
    }
    Ok((count > 0).then_some(output))
}

async fn write_archive(input: &Path, output: &Path, options: &Options) -> Result<(), String> {
    let resolved_input = input.canonicalize().map_err(|e| format!("หาไฟล์เข้าไม่สำเร็จ: {e}"))?;
    let resolved_output = if output.exists() {
        output.canonicalize()
    } else {
        output.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."))
            .canonicalize().map(|p| p.join(output.file_name().unwrap_or_default()))
    }.map_err(|e| format!("หา path ไฟล์ออกไม่สำเร็จ: {e}"))?;
    if resolved_input == resolved_output { return Err("ไฟล์เข้ากับไฟล์ออกต้องเป็นคนละ path".into()); }
    let (_, reader, entries) = load_entries(input).await?;
    let h = reader.get_header();
    let top_zoom = h.max_zoom.min(options.maxzoom.unwrap_or(MAX_ZOOM));
    if h.tile_type != TileType::Mvt { return Err("slim รองรับเฉพาะไทล์ MVT".into()); }
    if !matches!(h.tile_compression, Compression::None | Compression::Gzip)
        || !matches!(h.internal_compression(), Compression::None | Compression::Gzip) {
        return Err("slim รองรับการบีบอัด none และ gzip เท่านั้น".into());
    }
    let metadata = reader.get_metadata().await.map_err(|e| format!("อ่าน metadata ไม่สำเร็จ: {e}"))?;
    let mut source = File::open(input).map_err(|e| format!("เปิดไฟล์เข้าไม่สำเร็จ: {e}"))?;
    let dest = File::create(output).map_err(|e| format!("สร้างไฟล์ออกไม่สำเร็จ: {e}"))?;
    let mut writer = PmTilesWriter::new(h.tile_type)
        .internal_compression(h.internal_compression()).precompressed(h.tile_compression)
        .metadata(metadata).bounds(h.min_longitude, h.min_latitude, h.max_longitude, h.max_latitude)
        .center(h.center_longitude, h.center_latitude).center_zoom(h.center_zoom)
        .create(dest).map_err(|e| format!("สร้าง PMTiles ไม่สำเร็จ: {e}"))?;
    let mut min = None::<u8>;
    let mut max = 0;
    for entry in entries {
        let end = entry.tile_id() + u64::from(entry.run_length());
        let mut raw = None;
        for z in h.min_zoom..=top_zoom {
            let (zs, ze) = zoom_range(z);
            let start = entry.tile_id().max(zs);
            let end = end.min(ze);
            if start >= end { continue; }
            if raw.is_none() {
                let mut stored = vec![0; entry.length() as usize];
                source.seek(SeekFrom::Start(h.data_offset() + entry.offset()))
                    .and_then(|_| source.read_exact(&mut stored)).map_err(|e| format!("อ่านไทล์ไม่สำเร็จ: {e}"))?;
                raw = Some(if h.tile_compression == Compression::Gzip {
                    let mut bytes = Vec::new();
                    flate2::read::MultiGzDecoder::new(stored.as_slice()).read_to_end(&mut bytes)
                        .map_err(|e| format!("คลาย gzip ไม่สำเร็จ: {e}"))?;
                    bytes
                } else { stored });
            }
            let Some(tile) = transform(raw.as_deref().ok_or("อ่านไทล์ไม่สำเร็จ")?, z, top_zoom, options)
                .map_err(|e| format!("ไทล์ {} z{z}: {e}", entry.tile_id()))? else { continue; };
            let stored = if h.tile_compression == Compression::Gzip {
                let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::best());
                encoder.write_all(&tile).map_err(|e| format!("บีบ gzip ไม่สำเร็จ: {e}"))?;
                encoder.finish().map_err(|e| format!("ปิด gzip ไม่สำเร็จ: {e}"))?
            } else { tile };
            for id in start..end {
                writer.add_tile(TileId::new(id).map_err(|e| format!("tile id ไม่ถูกต้อง: {e}"))?.into(), &stored)
                    .map_err(|e| format!("เขียนไทล์ไม่สำเร็จ: {e}"))?;
            }
            min = Some(min.map_or(z, |m| m.min(z))); max = max.max(z);
        }
    }
    writer.set_zoom_range(min.unwrap_or(0), max);
    writer.finalize().map_err(|e| format!("ปิด PMTiles ไม่สำเร็จ: {e}"))
}

pub(super) async fn run(args: Vec<String>) -> Result<(), String> {
    if args.len() < 2 { return Err("วิธีใช้: pollen-cli slim <เข้า.pmtiles> <ออก.pmtiles> [ตัวเลือก]".into()); }
    let options = Options::parse(&args[2..])?;
    write_archive(Path::new(&args[0]), Path::new(&args[1]), &options).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::support::TestDir;
    use pmtiles::{AsyncPmTilesReader, TileCoord};

    fn layer(name: &str, packed: &[u8]) -> Vec<u8> {
        let mut feature = vec![8, 99];
        put_bytes(2, packed, &mut feature);
        feature.extend([24, 2, 34, 3, 9, 2, 4, 72, 129, 0]);
        let mut out = Vec::new();
        put_bytes(1, name.as_bytes(), &mut out);
        put_bytes(2, &feature, &mut out);
        for key in [b"drop".as_slice(), b"keep", b"unused"] { put_bytes(3, key, &mut out); }
        for value in [b"a".as_slice(), b"b", b"unused"] {
            let mut v = Vec::new(); put_bytes(1, value, &mut v); put_bytes(4, &v, &mut out);
        }
        out.extend([40, 128, 32, 120, 2, 160, 1, 129, 0]);
        out
    }

    fn tile(name: &str, packed: &[u8]) -> Vec<u8> {
        let mut out = Vec::new(); put_bytes(3, &layer(name, packed), &mut out); out
    }

    fn usage() -> HashMap<String, Usage> { parse_usage("roads\t5.5\t7\tkeep\n").unwrap() }

    #[test]
    fn removes_keys_reindexes_tags_and_preserves_every_other_field() {
        let original = layer("roads", &[0, 0, 1, 1, 1, 0]);
        let keep = HashSet::from(["keep".to_owned()]);
        let (_, out) = compact_layer(&original, Some(&keep)).unwrap();
        let fields_out = fields(&out).unwrap();
        let keys: Vec<_> = fields_out.iter().filter(|f| f.number == 3).map(|f| f.value).collect();
        assert_eq!(keys, [b"keep"]);
        let values: Vec<_> = fields_out.iter().filter(|f| f.number == 4).map(|f| f.value).collect();
        assert_eq!(values, [b"\x0a\x01a", b"\x0a\x01b"]);
        let feat = fields(fields_out.iter().find(|f| f.number == 2).unwrap().value).unwrap();
        assert_eq!(tags(&feat, 1, 2).unwrap(), [(0, 1), (0, 0)]);
        let original_fields = fields(&original).unwrap();
        let original_feat = fields(original_fields.iter().find(|f| f.number == 2).unwrap().value).unwrap();
        let unchanged = |parts: &[Field<'_>], excluded: &[u64]| -> Vec<u8> {
            parts.iter().filter(|f| !excluded.contains(&f.number)).flat_map(|f| f.raw.to_vec()).collect()
        };
        assert_eq!(unchanged(&feat, &[2]), unchanged(&original_feat, &[2]));
        assert_eq!(unchanged(&fields_out, &[2, 3, 4]), unchanged(&original_fields, &[2, 3, 4]));
        let (_, out) = compact_layer(&original, Some(&HashSet::from(["*".to_owned()]))).unwrap();
        assert_eq!(out, original);
    }

    #[test]
    fn top_zoom_keeps_layers_used_when_overzooming() {
        let input = tile("roads", &[0, 0]);
        let options = Options { usage: Some(usage()), layers: true, ..Options::default() };
        assert_eq!(transform(&input, 4, 4, &options).unwrap(), Some(input.clone()));
        assert!(transform(&input, 4, 5, &options).unwrap().is_none());
        assert!(transform(&input, 7, 7, &options).unwrap().is_none());
    }

    #[test]
    fn layer_selection_and_fractional_zoom_boundaries() {
        let input = tile("roads", &[0, 0]);
        let options = Options { usage: Some(usage()), layers: true, ..Options::default() };
        assert!(transform(&input, 4, MAX_ZOOM, &options).unwrap().is_none());
        assert_eq!(transform(&input, 5, MAX_ZOOM, &options).unwrap(), Some(input.clone()));
        assert_eq!(transform(&input, 6, MAX_ZOOM, &options).unwrap(), Some(input.clone()));
        assert!(transform(&input, 7, MAX_ZOOM, &options).unwrap().is_none());
        assert!(transform(&tile("other", &[0, 0]), 5, MAX_ZOOM, &options).unwrap().is_none());
        let options = Options { drop: HashSet::from(["roads".into()]), ..Options::default() };
        assert!(transform(&input, 5, MAX_ZOOM, &options).unwrap().is_none());
    }

    #[test]
    fn attributes_only_keeps_unknown_layers_and_all_features() {
        let options = Options { usage: Some(usage()), attrs: true, ..Options::default() };
        let out = transform(&tile("other", &[0, 0, 1, 1]), 0, MAX_ZOOM, &options).unwrap().unwrap();
        let parsed = fields(&out).unwrap();
        let layer = fields(parsed[0].value).unwrap();
        assert_eq!(layer.iter().filter(|f| f.number == 2).count(), 1);
        assert_eq!(layer.iter().filter(|f| f.number == 3 || f.number == 4).count(), 0);
    }

    #[test]
    fn rejects_unfinished_varint_and_excess_length() {
        assert!(transform(&[128], 0, MAX_ZOOM, &Options::default()).unwrap_err().contains("varint ไม่จบ"));
        assert!(transform(&[26, 5, 0], 0, MAX_ZOOM, &Options::default()).unwrap_err().contains("length เกินขอบ"));
        assert!(transform(&[255; 11], 0, MAX_ZOOM, &Options::default()).unwrap_err().contains("varint ล้นขอบเขต"));
    }

    #[test]
    fn rejects_odd_tags_and_out_of_range_key_or_value() {
        for (packed, error) in [(&[0][..], "tags เป็นจำนวนคี่"), (&[3, 0], "index เกินตาราง"),
            (&[0, 3], "index เกินตาราง"), (&[128], "varint ไม่จบ")] {
            assert!(transform(&tile("roads", packed), 0, MAX_ZOOM, &Options::default()).unwrap_err().contains(error));
        }
    }

    #[test]
    fn rejects_invalid_options_and_usage() {
        for text in ["roads\tNaN\t7\tk", "roads\t8\t7\tk", "roads\t0\t7", "roads\t0\t7\tk\nroads\t0\t7\tk"] {
            assert!(parse_usage(text).is_err());
        }
        for args in [vec!["--maxzoom", "32"], vec!["--maxzoom", "-1"], vec!["--what", "x"], vec!["--drop-layer"]] {
            assert!(Options::parse(&args.into_iter().map(str::to_owned).collect::<Vec<_>>()).is_err());
        }
    }

    fn fixture(path: &Path, compression: Compression) -> Vec<u8> {
        let raw = tile("roads", &[0, 0, 1, 1]);
        let mut writer = PmTilesWriter::new(TileType::Mvt).tile_compression(compression)
            .internal_compression(compression).metadata("{\"vector_layers\":[],\"name\":\"ทดสอบ\"}")
            .bounds(99.1234567, -12.7654321, 101.1234567, 15.7654321)
            .center(100.5018, 13.7563).center_zoom(9).min_zoom(5).max_zoom(7)
            .create(File::create(path).unwrap()).unwrap();
        for id in [zoom_range(5).0, zoom_range(5).0 + 1, zoom_range(6).0, zoom_range(7).0] {
            writer.add_tile(TileId::new(id).unwrap().into(), &raw).unwrap();
        }
        writer.finalize().unwrap(); raw
    }

    #[tokio::test]
    async fn roundtrip_header_metadata_content_and_nonconsecutive_dedup() {
        for compression in [Compression::None, Compression::Gzip] {
            let dir = TestDir::new();
            let input = dir.path().join("in.pmtiles"); let output = dir.path().join("out.pmtiles");
            let raw = fixture(&input, compression);
            write_archive(&input, &output, &Options::default()).await.unwrap();
            let (_, before, _) = load_entries(&input).await.unwrap();
            let (_, after, entries) = load_entries(&output).await.unwrap();
            let (a, b) = (before.get_header(), after.get_header());
            assert_eq!((a.min_zoom, a.max_zoom, a.center_zoom), (b.min_zoom, b.max_zoom, b.center_zoom));
            assert_eq!((a.min_longitude, a.min_latitude, a.max_longitude, a.max_latitude),
                (b.min_longitude, b.min_latitude, b.max_longitude, b.max_latitude));
            assert_eq!((a.center_longitude, a.center_latitude), (b.center_longitude, b.center_latitude));
            assert_eq!(a.tile_type, b.tile_type); assert_eq!(a.tile_compression, b.tile_compression);
            assert_eq!(a.internal_compression(), b.internal_compression());
            assert_eq!(before.get_metadata().await.unwrap(), after.get_metadata().await.unwrap());
            assert_eq!(b.n_addressed_tiles().unwrap().get(), 4);
            assert_eq!(b.n_tile_contents().unwrap().get(), 1);
            assert!(entries.iter().all(|e| e.offset() == entries[0].offset()));
            let read = after.get_tile_decompressed(TileCoord::new(6, 0, 0).unwrap()).await.unwrap().unwrap();
            assert_eq!(read.as_ref(), raw);
            assert_eq!(crate::measure(&output).await.unwrap().total().stored, u128::from(b.data_length()));
        }
    }

    #[tokio::test]
    async fn maxzoom_and_layer_filters_set_actual_header_range() {
        let dir = TestDir::new(); let input = dir.path().join("in.pmtiles"); let output = dir.path().join("out.pmtiles");
        fixture(&input, Compression::Gzip);
        let options = Options { maxzoom: Some(5), ..Options::default() };
        write_archive(&input, &output, &options).await.unwrap();
        let (_, reader, _) = load_entries(&output).await.unwrap();
        assert_eq!((reader.get_header().min_zoom, reader.get_header().max_zoom), (5, 5));
        assert_eq!(reader.get_header().n_addressed_tiles().unwrap().get(), 2);
        assert!(reader.get_tile(TileId::new(zoom_range(6).0).unwrap()).await.unwrap().is_none());
        drop(reader);
        let options = Options { usage: Some(parse_usage("roads\t6\t7\t*\n").unwrap()), layers: true, ..Options::default() };
        write_archive(&input, &output, &options).await.unwrap();
        let reader = AsyncPmTilesReader::new_with_path(&output).await.unwrap();
        assert_eq!((reader.get_header().min_zoom, reader.get_header().max_zoom), (6, 6));
        drop(reader);
        let options = Options { drop: HashSet::from(["roads".into()]), ..Options::default() };
        write_archive(&input, &output, &options).await.unwrap();
        let stats = crate::measure(&output).await.unwrap();
        assert_eq!(stats.total().addressed, 0);
        assert_eq!((stats.min_zoom, stats.max_zoom), (0, 0));
    }

    #[tokio::test]
    async fn refuses_same_path_before_truncating_input() {
        let dir = TestDir::new(); let input = dir.path().join("in.pmtiles"); fixture(&input, Compression::Gzip);
        let original = fs::read(&input).unwrap();
        assert!(write_archive(&input, &input, &Options::default()).await.unwrap_err().contains("คนละ path"));
        assert_eq!(fs::read(input).unwrap(), original);
    }
}
