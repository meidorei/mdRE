fn main() {
    println!("cargo:rerun-if-changed=scripts/assets.mjs");
    let node = std::env::var_os("MDRE_NODE").unwrap_or_else(|| "node".into());
    let status = std::process::Command::new(node)
        .arg("scripts/assets.mjs")
        .arg(std::env::var_os("OUT_DIR").expect("Cargo build directory"))
        .status()
        .expect("read the desktop strings and Muya fonts");
    assert!(status.success(), "could not prepare desktop resources");
    println!("cargo:rerun-if-changed=icon.rc");
    println!("cargo:rerun-if-changed=../static/icon.ico");
    embed_resource::compile("icon.rc", embed_resource::NONE)
        .manifest_required()
        .expect("embed the mdRE window icon");
}
