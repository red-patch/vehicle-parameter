use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut items: Vec<_> = entries.filter_map(Result::ok).collect();
    items.sort_by_key(|e| e.file_name());
    for entry in items {
        let path = entry.path();
        if path.is_dir() {
            collect_files(root, &path, out);
        } else if path.is_file() {
            if let Ok(rel) = path.strip_prefix(root) {
                let rel_str = rel.to_string_lossy().replace('\\', "/");
                out.push((rel_str, path));
            }
        }
    }
}

fn mime_for(rel: &str) -> &'static str {
    if rel.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if rel.ends_with(".js") || rel.ends_with(".mjs") {
        "application/javascript; charset=utf-8"
    } else if rel.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if rel.ends_with(".json") || rel.ends_with(".webmanifest") {
        "application/manifest+json; charset=utf-8"
    } else if rel.ends_with(".svg") {
        "image/svg+xml"
    } else if rel.ends_with(".png") {
        "image/png"
    } else if rel.ends_with(".ico") {
        "image/x-icon"
    } else {
        "application/octet-stream"
    }
}

fn generate_mobile_assets() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let dist_dir = manifest_dir.join("mobile-dist");
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let dest = out_dir.join("mobile_assets.rs");

    println!("cargo:rerun-if-changed=mobile-dist");

    let mut files = Vec::new();
    if dist_dir.is_dir() {
        collect_files(&dist_dir, &dist_dir, &mut files);
    }

    for (_, path) in &files {
        println!("cargo:rerun-if-changed={}", path.display());
    }

    let has_built = files.iter().any(|(rel, _)| rel == "index.html");
    let mut code = String::new();
    code.push_str(&format!(
        "pub const HAS_BUILT_MOBILE_DIST: bool = {};\n",
        if has_built { "true" } else { "false" }
    ));
    code.push_str(
        "pub fn get_embedded_mobile_asset(rel_path: &str) -> Option<(&'static [u8], &'static str)> {\n",
    );
    code.push_str("    match rel_path {\n");

    if has_built {
        for (rel, abs) in &files {
            let abs_str = abs.to_string_lossy().replace('\\', "/");
            let mime = mime_for(rel);
            code.push_str(&format!(
                "        {rel:?} => Some((include_bytes!({abs_str:?}), {mime:?})),\n"
            ));
        }
    }

    code.push_str("        _ => None,\n");
    code.push_str("    }\n");
    code.push_str("}\n");

    fs::write(&dest, code).expect("无法写入 mobile_assets.rs");
}

fn main() {
    generate_mobile_assets();
    tauri_build::build();
}
