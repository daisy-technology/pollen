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
        assert!(String::from_utf8(output.stderr).unwrap().contains("วิธีใช้: pollen-cli stats <ไฟล์.pmtiles>"));
    }
}
