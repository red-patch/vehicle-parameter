use std::env;
use std::fs;
use std::path::PathBuf;

fn main() {
    // 确保 bundle.resources 声明的 mobile-dist 目录在未运行 build:mobile 时也存在（避免裸跑 cargo test 报错）
    if let Ok(manifest_dir) = env::var("CARGO_MANIFEST_DIR") {
        let _ = fs::create_dir_all(PathBuf::from(manifest_dir).join("mobile-dist"));
    }
    tauri_build::build();
}
