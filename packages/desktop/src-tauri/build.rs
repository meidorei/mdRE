use std::{env, fs, path::PathBuf};

fn main() {
    // Package the same locales as the Electron host. Never resolve a renderer-supplied
    // locale name as a filesystem path.
    println!("cargo:rerun-if-changed=../static/locales");
    println!("cargo:rerun-if-changed=conversion-locales.json");
    let labels: serde_json::Value =
        serde_json::from_str(include_str!("conversion-locales.json")).unwrap();
    println!("cargo:rerun-if-changed=../dist/tauri-ui");
    #[cfg(all(debug_assertions, feature = "parity-tests"))]
    println!("cargo:rerun-if-changed=../dist/tauri-tests");
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    for entry in fs::read_dir("../static/locales").unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "json")
            && !path.to_string_lossy().ends_with(".min.json")
        {
            let mut data: serde_json::Value =
                serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            // The shared key names are also used by the Electron menu.
            // Only the native host has a built-in document converter.
            let lang = path.file_stem().unwrap().to_str().unwrap();
            let native = labels
                .get(lang)
                .unwrap_or_else(|| panic!("Missing conversion strings for {lang}"));
            data["menu"]["file"]["convertWithPandoc"] = native["title"].clone();
            data["menu"]["file"]["importReview"] = native["importReview"].clone();
            // Keep the shared settings component's command detection messages.
            let conversion = &mut data["preferences"]["general"]["pandoc"];
            for key in ["title", "description", "detailedDescription"] {
                conversion[key] = native[key].clone();
            }
            data["dialog"]
                .as_object_mut()
                .unwrap()
                .remove("installPandoc");
            fs::write(
                out.join(path.file_name().unwrap()),
                serde_json::to_vec(&data).unwrap(),
            )
            .unwrap();
        }
    }
    let windows = tauri_build::WindowsAttributes::new().window_icon_path("../static/icon.ico");
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).unwrap();
}
