use std::collections::HashMap;
use std::fmt::Write as _;
use std::io::Write as _;
use std::path::Path;
use std::process::ExitCode;
use std::sync::Arc;

use futures_util::TryStreamExt;
use pmtiles::{AsyncPmTilesReader, MAX_ZOOM, PYRAMID_SIZE_BY_ZOOM};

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

async fn measure(path: &Path) -> Result<Stats, String> {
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

    let mut entries: Vec<_> = Arc::clone(&reader).entries().try_collect().await
        .map_err(|e| format!("อ่าน directory ของ {} ไม่สำเร็จ: {e}", path.display()))?;
    // entries() traverses breadth first; sorting makes the first owner the lowest zoom,
    // even when the root mixes tiles and pointers to deeper directories.
    entries.sort_by_key(|entry| entry.tile_id());
    let mut rows = vec![ZoomStats::default(); usize::from(header.max_zoom) + 1];
    let mut offsets = HashMap::new();
    let mut previous_end = 0;
    for entry in entries {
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
        let first_content = match offsets.insert(entry.offset(), entry.length()) {
            None => true,
            Some(length) if length == entry.length() => false,
            Some(_) => return Err("ไทล์ที่ชี้ offset เดียวกันมี length ต่างกัน".into()),
        };
        let mut content_pending = first_content;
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

async fn run() -> Result<(), String> {
    let mut args = std::env::args().skip(1);
    let command = args.next();
    let filename = args.next();
    if command.as_deref() != Some("stats") || filename.is_none() || args.next().is_some() {
        return Err("วิธีใช้: pollen-cli stats <ไฟล์.pmtiles>".into());
    }
    let filename = filename.ok_or("ไม่ได้ระบุไฟล์ PMTiles")?;
    let path = Path::new(&filename);
    let stats = measure(path).await?;
    std::io::stdout().lock().write_all(stats.render(path).as_bytes())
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
