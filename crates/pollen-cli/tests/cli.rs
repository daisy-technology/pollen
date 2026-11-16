use std::process::Command;

mod support;
use support::TestDir;

#[test]
fn missing_unicode_filename_returns_thai_error_without_panic() {
    let dir = TestDir::new();
    let path = dir.path().join("ไม่มีไฟล์นี้.pmtiles");
    let output = Command::new(env!("CARGO_BIN_EXE_pollen-cli"))
        .arg("stats").arg(&path).output().unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(output.stdout.is_empty());
    let error = String::from_utf8(output.stderr).unwrap();
    assert!(error.contains("ข้อผิดพลาด: อ่านขนาดไฟล์"));
    assert!(error.contains("ไม่มีไฟล์นี้.pmtiles"));
    assert!(!error.contains("panicked"));
}

#[test]
fn malformed_archive_returns_error_without_panic() {
    let dir = TestDir::new();
    let path = dir.path().join("invalid.pmtiles");
    std::fs::write(&path, b"not a PMTiles archive").unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_pollen-cli"))
        .arg("stats").arg(&path).output().unwrap();
    assert_eq!(output.status.code(), Some(1));
    let error = String::from_utf8(output.stderr).unwrap();
    assert!(error.contains("เปิดไฟล์ PMTiles"));
    assert!(!error.contains("panicked"));
}

#[test]
fn invalid_arguments_show_usage_and_exit_one() {
    for args in [vec![], vec!["stats"], vec!["other", "file.pmtiles"], vec!["stats", "a", "b"]] {
        let output = Command::new(env!("CARGO_BIN_EXE_pollen-cli"))
            .args(args).output().unwrap();
        assert_eq!(output.status.code(), Some(1));
        assert!(String::from_utf8(output.stderr).unwrap().contains("วิธีใช้: pollen-cli stats|layers <ไฟล์.pmtiles>"));
    }
}

#[test]
fn layers_command_prints_two_layers_and_reports_corrupt_mvt() {
    use pmtiles::{Compression, PmTilesWriter, TileId, TileType};
    let dir = TestDir::new();
    let path = dir.path().join("layers.pmtiles");
    let raw = [26, 13, 10, 5, b'r', b'o', b'a', b'd', b's', 18, 2, 24, 1, 120, 2,
        26, 14, 10, 6, b'p', b'l', b'a', b'c', b'e', b's', 18, 2, 24, 1, 120, 2];
    for data in [&raw[..], &[26, 255][..]] {
        let mut writer = PmTilesWriter::new(TileType::Mvt)
            .tile_compression(Compression::Gzip)
            .create(std::fs::File::create(&path).unwrap()).unwrap();
        writer.add_tile(TileId::new(0).unwrap().into(), data).unwrap();
        writer.finalize().unwrap();
        let output = Command::new(env!("CARGO_BIN_EXE_pollen-cli"))
            .arg("layers").arg(&path).output().unwrap();
        if data == raw {
            assert!(output.status.success());
            assert!(output.stderr.is_empty());
            let text = String::from_utf8(output.stdout).unwrap();
            assert!(text.contains("| roads | 1 | 1 | 15 |"));
            assert!(text.contains("| places | 1 | 1 | 16 |"));
            assert!(text.contains("| รวม | 2 | 2 | 31 | 100.00 |"));
        } else {
            assert_eq!(output.status.code(), Some(1));
            assert!(output.stdout.is_empty());
            let error = String::from_utf8(output.stderr).unwrap();
            assert!(error.contains("ข้อมูล protobuf เสีย"));
            assert!(!error.contains("panicked"));
        }
    }
}
