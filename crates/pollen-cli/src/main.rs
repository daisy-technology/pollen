use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::io::{Read as _, Seek as _, SeekFrom, Write as _};
use std::path::Path;
use std::process::ExitCode;
use std::sync::Arc;

use futures_util::TryStreamExt;
use pmtiles::{AsyncPmTilesReader, Compression, DirEntry, FileBackend, MAX_ZOOM, PYRAMID_SIZE_BY_ZOOM};

mod slim;

#[derive(Clone, Debug, Default, PartialEq)]
struct ZoomStats {
    addressed: u128,
    unique: u128,
    stored: u128,
    without_dedupe: u128,
}

struct Stats {
    file_size: u64,
    min_zoom: u8,
    max_zoom: u8,
    tile_data_length: u64,
    rows: Vec<ZoomStats>,
}

fn zoom_range(zoom: u8) -> (u64, u64) {
    let start = PYRAMID_SIZE_BY_ZOOM[usize::from(zoom)];
    (start, start + 4_u64.pow(u32::from(zoom)))
}

async fn load_entries(path: &Path) -> Result<(u64, Arc<AsyncPmTilesReader<FileBackend>>, Vec<DirEntry>), String> {
    let file_size = std::fs::metadata(path)
        .map_err(|e| format!("อ่านขนาดไฟล์ {} ไม่สำเร็จ: {e}", path.display()))?
        .len();
    let reader = Arc::new(AsyncPmTilesReader::new_with_path(path).await
        .map_err(|e| format!("เปิดไฟล์ PMTiles {} ไม่สำเร็จ: {e}", path.display()))?);
    let header = reader.get_header();
    if header.min_zoom > header.max_zoom || header.max_zoom > MAX_ZOOM {
        return Err("ช่วง zoom ใน header ไม่ถูกต้อง".into());
    }
    if header.data_offset().checked_add(header.data_length()).is_none_or(|end| end > file_size) {
        return Err("ส่วน tile data ใน header เกินขนาดไฟล์".into());
    }

    // shortcut: โหลด entry ทั้งไฟล์เข้าหน่วยความจำสำหรับภาพรวมและรายพื้นที่ ไม่ใช่ไฟล์ทั้งโลก
    let mut entries: Vec<_> = Arc::clone(&reader).entries().try_collect().await
        .map_err(|e| format!("อ่าน directory ของ {} ไม่สำเร็จ: {e}", path.display()))?;
    // entries() traverses breadth first; sorting makes the first owner the lowest zoom,
    // even when the root mixes tiles and pointers to deeper directories.
    entries.sort_by_key(|entry| entry.tile_id());
    let mut offsets = HashMap::new();
    let mut previous_end = 0;
    for entry in &entries {
        let start = entry.tile_id();
        let end = start.checked_add(u64::from(entry.run_length()))
            .ok_or("ช่วง tile id ล้นขอบเขต")?;
        if start < previous_end || start < zoom_range(header.min_zoom).0
            || end > zoom_range(header.max_zoom).1
        {
            return Err("ช่วง tile id ซ้อนกันหรืออยู่นอกช่วง zoom ของ header".into());
        }
        previous_end = end;
        if entry.offset().checked_add(u64::from(entry.length()))
            .is_none_or(|end| end > header.data_length())
        {
            return Err("offset และ length ของไทล์เกินส่วน tile data".into());
        }
        if let Some(length) = offsets.insert(entry.offset(), entry.length()) {
            if length != entry.length() {
                return Err("ไทล์ที่ชี้ offset เดียวกันมี length ต่างกัน".into());
            }
        }
    }
    Ok((file_size, reader, entries))
}

async fn measure(path: &Path) -> Result<Stats, String> {
    let (file_size, reader, entries) = load_entries(path).await?;
    let header = reader.get_header();
    let mut rows = vec![ZoomStats::default(); usize::from(header.max_zoom) + 1];
    let mut offsets = HashSet::new();
    for entry in entries {
        let start = entry.tile_id();
        let end = start + u64::from(entry.run_length());
        let mut content_pending = offsets.insert(entry.offset());
        for zoom in header.min_zoom..=header.max_zoom {
            let (zoom_start, zoom_end) = zoom_range(zoom);
            let count = end.min(zoom_end).saturating_sub(start.max(zoom_start));
            if count == 0 {
                continue;
            }
            let row = &mut rows[usize::from(zoom)];
            row.addressed += u128::from(count);
            row.without_dedupe += u128::from(entry.length()) * u128::from(count);
            if content_pending {
                row.unique += 1;
                row.stored += u128::from(entry.length());
                content_pending = false;
            }
        }
    }
    Ok(Stats {
        file_size,
        min_zoom: header.min_zoom,
        max_zoom: header.max_zoom,
        tile_data_length: header.data_length(),
        rows,
    })
}

impl Stats {
    fn total(&self) -> ZoomStats {
        let mut total = ZoomStats::default();
        for row in &self.rows {
            total.addressed += row.addressed;
            total.unique += row.unique;
            total.stored += row.stored;
            total.without_dedupe += row.without_dedupe;
        }
        total
    }

    fn render(&self, path: &Path) -> String {
        let mut output = String::new();
        let total = self.total();
        let _ = writeln!(output, "ไฟล์: {}", path.display());
        let _ = writeln!(output, "ขนาดไฟล์ทั้งไฟล์: {} byte", self.file_size);
        let _ = writeln!(output, "min zoom: {} · max zoom: {}", self.min_zoom, self.max_zoom);
        let _ = writeln!(output, "tile_data_length: {} byte\n", self.tile_data_length);
        output.push_str("| zoom | ไทล์ที่ระบุตำแหน่ง | เนื้อไทล์ไม่ซ้ำ | byte ที่เก็บจริง | byte ถ้าไม่ dedupe | สัดส่วนของ byte ที่เก็บจริง (%) |\n");
        output.push_str("| --- | ---: | ---: | ---: | ---: | ---: |\n");
        for zoom in self.min_zoom..=self.max_zoom {
            append_row(&mut output, &zoom.to_string(), &self.rows[usize::from(zoom)], total.stored);
        }
        append_row(&mut output, "รวม", &total, total.stored);
        let verdict = if total.stored == u128::from(self.tile_data_length) { "ตรง" } else { "ไม่ตรง" };
        let _ = writeln!(output, "\nตรวจผลรวม: byte ที่เก็บจริง = {} byte; tile_data_length = {} byte — {verdict}", total.stored, self.tile_data_length);
        output
    }
}

fn append_row(output: &mut String, label: &str, row: &ZoomStats, total: u128) {
    let percent = if total == 0 { 0.0 } else { row.stored as f64 * 100.0 / total as f64 };
    let _ = writeln!(output, "| {label} | {} | {} | {} | {} | {percent:.2} |", row.addressed, row.unique, row.stored, row.without_dedupe);
}

fn varint(input: &mut &[u8]) -> Result<u64, String> {
    let mut value = 0;
    for shift in (0..70).step_by(7) {
        let (&byte, rest) = input.split_first().ok_or("ข้อมูล protobuf เสีย: varint ไม่จบ")?;
        *input = rest;
        if shift == 63 && byte > 1 {
            return Err("ข้อมูล protobuf เสีย: varint ล้นขอบเขต".into());
        }
        value |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Ok(value);
        }
    }
    Err("ข้อมูล protobuf เสีย: varint ไม่จบ".into())
}

fn take_bytes<'a>(input: &mut &'a [u8], length: u64) -> Result<&'a [u8], String> {
    let length = usize::try_from(length).map_err(|_| "ข้อมูล protobuf เสีย: length ล้นขอบเขต")?;
    if length > input.len() {
        return Err("ข้อมูล protobuf เสีย: length เกินขอบ".into());
    }
    let (bytes, rest) = input.split_at(length);
    *input = rest;
    Ok(bytes)
}

fn field<'a>(input: &mut &'a [u8]) -> Result<(u64, u8, &'a [u8]), String> {
    let tag = varint(input)?;
    let number = tag >> 3;
    let wire = (tag & 7) as u8;
    if number == 0 || number > 0x1fff_ffff {
        return Err("ข้อมูล protobuf เสีย: หมายเลข field ไม่ถูกต้อง".into());
    }
    let bytes = match wire {
        0 => { varint(input)?; &[][..] }
        1 => take_bytes(input, 8)?,
        2 => { let length = varint(input)?; take_bytes(input, length)? }
        5 => take_bytes(input, 4)?,
        _ => return Err(format!("ข้อมูล protobuf เสีย: ไม่รองรับ wire type {wire}")),
    };
    Ok((number, wire, bytes))
}

#[derive(Debug, Default)]
struct LayerStats {
    tiles: u128,
    features: u128,
    keys: u128,
    bytes: u128,
    by_zoom: Vec<u128>,
}

fn parse_tile(mut input: &[u8]) -> Result<HashMap<String, LayerStats>, String> {
    let mut layers: HashMap<String, LayerStats> = HashMap::new();
    while !input.is_empty() {
        let before = input.len();
        let (number, wire, mut layer) = field(&mut input)?;
        if number != 3 { continue; }
        if wire != 2 { return Err("ข้อมูล MVT เสีย: layers ต้องเป็น length-delimited".into()); }
        let bytes = (before - input.len()) as u128;
        let mut name = None;
        let mut features = 0;
        let mut keys = 0;
        while !layer.is_empty() {
            let (number, wire, value) = field(&mut layer)?;
            if matches!(number, 1..=3) && wire != 2 {
                return Err("ข้อมูล MVT เสีย: name/features/keys ต้องเป็น length-delimited".into());
            }
            match number {
                1 => name = Some(std::str::from_utf8(value)
                    .map_err(|_| "ข้อมูล MVT เสีย: ชื่อ layer ไม่ใช่ UTF-8")?.to_owned()),
                2 => features += 1,
                3 => keys += 1,
                _ => {}
            }
        }
        let name = name.ok_or("ข้อมูล MVT เสีย: layer ไม่มี name")?;
        let row = layers.entry(name).or_default();
        row.tiles = 1;
        row.features += features;
        row.keys += keys;
        // รวม tag และ length ของ Tile.layers เพื่อให้รวม byte ของ layer ได้ครบทั้งไทล์ปกติ
        row.bytes += bytes;
    }
    Ok(layers)
}

struct Layers {
    unique: u128,
    compressed: u128,
    uncompressed: u128,
    min_zoom: u8,
    max_zoom: u8,
    rows: HashMap<String, LayerStats>,
}

async fn measure_layers(path: &Path) -> Result<Layers, String> {
    let (_, reader, entries) = load_entries(path).await?;
    let header = reader.get_header();
    if !matches!(header.tile_compression, Compression::None | Compression::Gzip) {
        return Err(format!("ไม่รองรับการบีบอัดไทล์ {:?}; รองรับ none และ gzip", header.tile_compression));
    }
    let mut file = std::fs::File::open(path).map_err(|e| format!("เปิดเนื้อไทล์ไม่สำเร็จ: {e}"))?;
    let mut result = Layers {
        unique: 0, compressed: 0, uncompressed: 0,
        min_zoom: header.min_zoom, max_zoom: header.max_zoom, rows: HashMap::new(),
    };
    let mut offsets = HashSet::new();
    for entry in entries {
        if !offsets.insert(entry.offset()) { continue; }
        let zoom = (header.min_zoom..=header.max_zoom)
            .find(|&zoom| entry.tile_id() < zoom_range(zoom).1)
            .ok_or("หา zoom ของไทล์ไม่สำเร็จ")?;
        let mut stored = vec![0; entry.length() as usize];
        file.seek(SeekFrom::Start(header.data_offset() + entry.offset()))
            .and_then(|_| file.read_exact(&mut stored))
            .map_err(|e| format!("อ่านเนื้อไทล์ offset {} ไม่สำเร็จ: {e}", entry.offset()))?;
        result.unique += 1;
        result.compressed += u128::from(entry.length());
        let raw = if header.tile_compression == Compression::Gzip {
            let mut raw = Vec::new();
            flate2::read::MultiGzDecoder::new(stored.as_slice()).read_to_end(&mut raw)
                .map_err(|e| format!("คลาย gzip ของไทล์ offset {} ไม่สำเร็จ: {e}", entry.offset()))?;
            raw
        } else { stored };
        result.uncompressed += raw.len() as u128;
        for (name, layer) in parse_tile(&raw)
            .map_err(|e| format!("ไทล์ offset {}: {e}", entry.offset()))? {
            let row = result.rows.entry(name).or_default();
            row.tiles += layer.tiles;
            row.features += layer.features;
            row.keys += layer.keys;
            row.bytes += layer.bytes;
            row.by_zoom.resize(usize::from(header.max_zoom) + 1, 0);
            row.by_zoom[usize::from(zoom)] += layer.bytes;
        }
    }
    Ok(result)
}

fn markdown_name(name: &str) -> String {
    name.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
        .replace('|', "&#124;").replace(['\r', '\n'], " ")
}

impl Layers {
    fn render(&self, path: &Path) -> String {
        let mut output = String::new();
        let ratio = if self.compressed == 0 { 0.0 } else { self.uncompressed as f64 / self.compressed as f64 };
        let _ = writeln!(output, "ไฟล์: {}", path.display());
        let _ = writeln!(output, "จำนวนไทล์เนื้อไม่ซ้ำที่อ่าน: {}", self.unique);
        let _ = writeln!(output, "byte หลังบีบอัดรวม: {}", self.compressed);
        let _ = writeln!(output, "byte ก่อนบีบอัดรวม: {}", self.uncompressed);
        let _ = writeln!(output, "อัตราบีบอัด (ก่อน/หลัง): {ratio:.2}:1\n");
        output.push_str("byte ต่อ layer รวม tag และ length ของ Tile.layers; สัดส่วนคิดจาก byte ของ layer รวม\n\n");
        output.push_str("| layer | ไทล์ที่มี | features | byte ก่อนบีบอัด | สัดส่วน (%) |\n| --- | ---: | ---: | ---: | ---: |\n");
        let mut rows: Vec<_> = self.rows.iter().collect();
        rows.sort_by(|(an, a), (bn, b)| b.bytes.cmp(&a.bytes).then_with(|| an.cmp(bn)));
        let total: u128 = rows.iter().map(|(_, row)| row.bytes).sum();
        let mut tiles = 0;
        let mut features = 0;
        for (name, row) in &rows {
            tiles += row.tiles;
            features += row.features;
            let percent = if total == 0 { 0.0 } else { row.bytes as f64 * 100.0 / total as f64 };
            let _ = writeln!(output, "| {} | {} | {} | {} | {percent:.2} |", markdown_name(name), row.tiles, row.features, row.bytes);
        }
        let percent = if total == 0 { 0.0 } else { 100.0 };
        let _ = writeln!(output, "| รวม | {tiles} | {features} | {total} | {percent:.2} |\n");
        output.push_str("ไทล์ที่มีในแถวรวมคือผลรวมการพบ layer ในไทล์ (ไทล์เดียวมีได้หลาย layer)\n\n| zoom |");
        for (name, _) in rows.iter().take(6) {
            let _ = write!(output, " {} |", markdown_name(name));
        }
        output.push_str(" อื่น ๆ |\n| --- |");
        for _ in 0..rows.len().min(6) { output.push_str(" ---: |"); }
        output.push_str(" ---: |\n");
        for zoom in self.min_zoom..=self.max_zoom {
            let _ = write!(output, "| {zoom} |");
            for (_, row) in rows.iter().take(6) {
                let _ = write!(output, " {} |", row.by_zoom[usize::from(zoom)]);
            }
            let other: u128 = rows.iter().skip(6).map(|(_, row)| row.by_zoom[usize::from(zoom)]).sum();
            let _ = writeln!(output, " {other} |");
        }
        output
    }
}

async fn run() -> Result<(), String> {
    let mut args = std::env::args().skip(1);
    let command = args.next();
    if command.as_deref() == Some("slim") {
        return slim::run(args.collect()).await;
    }
    let filename = args.next();
    if !matches!(command.as_deref(), Some("stats" | "layers")) || filename.is_none() || args.next().is_some() {
        return Err("วิธีใช้: pollen-cli stats|layers <ไฟล์.pmtiles> หรือ slim <เข้า.pmtiles> <ออก.pmtiles> [ตัวเลือก]".into());
    }
    let filename = filename.ok_or("ไม่ได้ระบุไฟล์ PMTiles")?;
    let path = Path::new(&filename);
    let output = if command.as_deref() == Some("layers") {
        measure_layers(path).await?.render(path)
    } else {
        measure(path).await?.render(path)
    };
    std::io::stdout().lock().write_all(output.as_bytes())
        .map_err(|e| format!("พิมพ์ผลไม่สำเร็จ: {e}"))
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> ExitCode {
    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            let _ = writeln!(std::io::stderr().lock(), "ข้อผิดพลาด: {error}");
            ExitCode::from(1)
        }
    }
}

#[cfg(test)]
#[path = "../tests/support/mod.rs"]
mod support;

#[cfg(test)]
mod tests {
    use super::*;
    use pmtiles::{Compression, Header, PmTilesWriter, TileId, TileType};
    use std::fs::{self, File};
    use std::path::PathBuf;
    use crate::support::TestDir;

    fn fixture(tiles: &[(u64, &[u8])], max_zoom: u8, compression: Compression) -> (TestDir, PathBuf) {
        let dir = TestDir::new();
        let path = dir.path().join("fixture.pmtiles");
        let mut writer = PmTilesWriter::new(TileType::Png)
            .internal_compression(compression)
            .tile_compression(Compression::None)
            .min_zoom(0).max_zoom(max_zoom)
            .create(File::create(&path).unwrap()).unwrap();
        for &(id, data) in tiles {
            writer.add_tile(TileId::new(id).unwrap().into(), data).unwrap();
        }
        writer.finalize().unwrap();
        (dir, path)
    }

    fn mvt_layer(name: &str, features: usize) -> Vec<u8> {
        let mut layer = vec![10, name.len() as u8];
        layer.extend(name.as_bytes());
        for _ in 0..features { layer.extend([18, 2, 24, 1]); }
        layer.extend([26, 1, b'k', 40, 128, 32, 120, 2]);
        let mut field = vec![26, layer.len() as u8];
        field.extend(layer);
        field
    }

    fn mvt_fixture(raw: &[u8], gzip: bool) -> (TestDir, PathBuf) {
        let dir = TestDir::new();
        let path = dir.path().join("layers.pmtiles");
        let mut writer = PmTilesWriter::new(TileType::Mvt)
            .internal_compression(Compression::None)
            .tile_compression(if gzip { Compression::Gzip } else { Compression::None })
            .min_zoom(0).max_zoom(2)
            .create(File::create(&path).unwrap()).unwrap();
        for id in [0, 1, 5] {
            writer.add_tile(TileId::new(id).unwrap().into(), raw).unwrap();
        }
        writer.finalize().unwrap();
        (dir, path)
    }

    #[tokio::test]
    async fn layers_read_two_layers_none_and_gzip_and_dedupe_across_zoom() {
        let roads = mvt_layer("roads", 2);
        let places = mvt_layer("places", 1);
        let raw = [roads.clone(), places.clone()].concat();
        for gzip in [false, true] {
            let (_dir, path) = mvt_fixture(&raw, gzip);
            let layers = measure_layers(&path).await.unwrap();
            assert_eq!(layers.unique, 1);
            assert_eq!(layers.uncompressed, raw.len() as u128);
            assert_eq!(layers.compressed, measure(&path).await.unwrap().total().stored);
            let row = &layers.rows["roads"];
            assert_eq!((row.tiles, row.features, row.keys), (1, 2, 1));
            assert_eq!(row.bytes, roads.len() as u128);
            assert_eq!(row.by_zoom, vec![roads.len() as u128, 0, 0]);
            assert_eq!(layers.rows["places"].features, 1);
            assert_eq!(layers.rows["places"].bytes, places.len() as u128);
            let output = layers.render(&path);
            assert!(output.contains("| roads | 1 | 2 |"));
            assert!(output.contains("| zoom | roads | places | อื่น ๆ |"));
            assert!(output.ends_with("| 2 | 0 | 0 | 0 |\n"));
        }
    }

    #[tokio::test]
    async fn layers_reject_corrupt_protobuf_gzip_and_unsupported_compression() {
        for raw in [&[0x80][..], &[26, 8, 10][..], &[26, 2, 10, 8][..]] {
            let (_dir, path) = mvt_fixture(raw, false);
            assert!(measure_layers(&path).await.err().unwrap().contains("ข้อมูล protobuf เสีย"));
        }
        let raw = mvt_layer("roads", 1);
        let (_dir, path) = mvt_fixture(&raw, false);
        let mut bytes = fs::read(&path).unwrap();
        bytes[98] = Compression::Gzip as u8;
        fs::write(&path, &bytes).unwrap();
        assert!(measure_layers(&path).await.err().unwrap().contains("คลาย gzip"));
        bytes[98] = Compression::Brotli as u8;
        fs::write(&path, bytes).unwrap();
        assert!(measure_layers(&path).await.err().unwrap().contains("ไม่รองรับการบีบอัดไทล์"));
    }

    #[test]
    fn protobuf_rejects_overflow_truncation_and_invalid_fields() {
        for raw in [vec![0x80; 10], vec![0xff; 10], vec![0], vec![15], vec![9, 0], vec![13, 0],
            vec![26, 0], vec![26, 2, 8, 1], vec![26, 3, 10, 1, 0xff]] {
            assert!(parse_tile(&raw).is_err(), "{raw:?}");
        }
        let mut raw = vec![8, 1, 17, 0, 0, 0, 0, 0, 0, 0, 0, 37, 0, 0, 0, 0];
        raw.extend(mvt_layer("roads", 1));
        raw.extend(mvt_layer("roads", 2));
        let layers = parse_tile(&raw).unwrap();
        assert_eq!(layers["roads"].tiles, 1);
        assert_eq!(layers["roads"].features, 3);
        assert_eq!(layers["roads"].keys, 2);
    }

    #[tokio::test]
    async fn layers_render_top_six_other_bucket_and_empty_archive() {
        let raw: Vec<_> = (1..=8).flat_map(|n| mvt_layer(&format!("layer{n}"), n)).collect();
        let (_dir, path) = mvt_fixture(&raw, false);
        let layers = measure_layers(&path).await.unwrap();
        let output = layers.render(&path);
        let expected_other = layers.rows["layer1"].bytes + layers.rows["layer2"].bytes;
        assert!(output.contains("| zoom | layer8 | layer7 | layer6 | layer5 | layer4 | layer3 | อื่น ๆ |"));
        assert!(output.contains(&format!(" {expected_other} |\n")));
        let (_dir, path) = fixture(&[], 0, Compression::None);
        let output = measure_layers(&path).await.unwrap().render(&path);
        assert!(output.contains("อัตราบีบอัด (ก่อน/หลัง): 0.00:1"));
        assert!(output.contains("| รวม | 0 | 0 | 0 | 0.00 |"));
    }

    #[test]
    fn tile_id_boundaries_for_every_zoom() {
        for zoom in 0..=MAX_ZOOM {
            let (start, end) = zoom_range(zoom);
            assert_eq!(u128::from(start), (4_u128.pow(u32::from(zoom)) - 1) / 3);
            assert_eq!(pmtiles::TileCoord::from(TileId::new(start).unwrap()).z(), zoom);
            assert_eq!(pmtiles::TileCoord::from(TileId::new(end - 1).unwrap()).z(), zoom);
            if zoom < MAX_ZOOM {
                assert_eq!(end, zoom_range(zoom + 1).0);
            }
        }
    }

    #[tokio::test]
    async fn run_crossing_zoom_boundary_is_split() {
        let (_dir, path) = fixture(&[(3, b"abc"), (4, b"abc"), (5, b"abc"), (6, b"abc")], 2, Compression::Gzip);
        let reader = Arc::new(AsyncPmTilesReader::new_with_path(&path).await.unwrap());
        let entries: Vec<_> = reader.entries().try_collect().await.unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].run_length(), 4);
        let stats = measure(&path).await.unwrap();
        assert_eq!(stats.rows[1], ZoomStats { addressed: 2, unique: 1, stored: 3, without_dedupe: 6 });
        assert_eq!(stats.rows[2], ZoomStats { addressed: 2, unique: 0, stored: 0, without_dedupe: 6 });
        assert_eq!(stats.total().stored, u128::from(stats.tile_data_length));
    }

    #[tokio::test]
    async fn separate_entries_sharing_offset_count_content_once() {
        let (_dir, path) = fixture(&[(0, b"abc"), (1, b"XY"), (2, b"abc"), (5, b"abc")], 2, Compression::None);
        let reader = Arc::new(AsyncPmTilesReader::new_with_path(&path).await.unwrap());
        let entries: Vec<_> = reader.entries().try_collect().await.unwrap();
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0].offset(), entries[2].offset());
        assert_eq!(entries[0].offset(), entries[3].offset());
        let stats = measure(&path).await.unwrap();
        assert_eq!(stats.rows[0], ZoomStats { addressed: 1, unique: 1, stored: 3, without_dedupe: 3 });
        assert_eq!(stats.rows[1], ZoomStats { addressed: 2, unique: 1, stored: 2, without_dedupe: 5 });
        assert_eq!(stats.rows[2], ZoomStats { addressed: 1, unique: 0, stored: 0, without_dedupe: 3 });
        assert_eq!(stats.total(), ZoomStats { addressed: 4, unique: 2, stored: 5, without_dedupe: 11 });
    }

    #[tokio::test]
    async fn reads_all_leaf_directories_written_by_crate() {
        let tiles: Vec<_> = (0_u64..5000).map(|id| (id * 2, id.to_le_bytes())).collect();
        let borrowed: Vec<_> = tiles.iter().map(|(id, data)| (*id, data.as_slice())).collect();
        let (_dir, path) = fixture(&borrowed, 7, Compression::None);
        let stats = measure(&path).await.unwrap();
        let reader = AsyncPmTilesReader::new_with_path(&path).await.unwrap();
        assert!(reader.get_header().leaf_length() > 0);
        assert_eq!(stats.total(), ZoomStats { addressed: 5000, unique: 5000, stored: 40000, without_dedupe: 40000 });
        assert_eq!(stats.total().stored, u128::from(stats.tile_data_length));
    }

    #[tokio::test]
    async fn reads_nested_leaves_and_assigns_content_to_lowest_zoom() {
        let (_dir, path) = fixture(&[(0, b"same"), (1, b"other"), (5, b"same")], 2, Compression::None);
        let mut bytes = fs::read(&path).unwrap();
        let header = Header::try_from_bytes(bytes[..127].to_vec().into()).unwrap();
        let start = header.root_offset() as usize;
        let root = bytes[start..start + header.root_length() as usize].to_vec();
        assert!(root.len() < 127);
        let leaf_offset = bytes.len() as u64;
        // Root mixes a direct z2 tile and a pointer to two nested leaf directories.
        // Keep the original z0/z1 entries in the deepest leaf, excluding its z2 entry.
        let deepest = [2, 0, 1, 1, 1, 4, 5, 1, 0];
        let middle = [1, 0, 0, deepest.len() as u8, 6];
        let mixed_root = [2, 0, 5, 0, 1, 5, 4, 1, 1];
        bytes[start..start + mixed_root.len()].copy_from_slice(&mixed_root);
        bytes[16..24].copy_from_slice(&(mixed_root.len() as u64).to_le_bytes());
        bytes[40..48].copy_from_slice(&leaf_offset.to_le_bytes());
        bytes[48..56].copy_from_slice(&((middle.len() + deepest.len()) as u64).to_le_bytes());
        bytes.extend(middle);
        bytes.extend(deepest);
        fs::write(&path, bytes).unwrap();
        let stats = measure(&path).await.unwrap();
        assert_eq!(stats.rows[0].stored, 4);
        assert_eq!(stats.rows[1].stored, 5);
        assert_eq!(stats.rows[2].stored, 0);
        assert_eq!(stats.total(), ZoomStats { addressed: 3, unique: 2, stored: 9, without_dedupe: 13 });
    }

    #[tokio::test]
    async fn rejects_tile_data_outside_section() {
        let (_dir, path) = fixture(&[(0, b"abc")], 0, Compression::None);
        let mut bytes = fs::read(&path).unwrap();
        bytes[64..72].copy_from_slice(&2_u64.to_le_bytes());
        fs::write(&path, bytes).unwrap();
        assert!(measure(&path).await.err().unwrap().contains("tile data"));
    }

    #[tokio::test]
    async fn empty_archive_prints_zero_percent_and_matching_total() {
        let (_dir, path) = fixture(&[], 0, Compression::None);
        let stats = measure(&path).await.unwrap();
        let output = stats.render(&path);
        assert!(output.contains("| รวม | 0 | 0 | 0 | 0 | 0.00 |"));
        assert!(output.ends_with("— ตรง\n"));
    }
}
