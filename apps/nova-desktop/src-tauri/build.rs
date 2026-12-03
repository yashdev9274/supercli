fn main() {
    println!(
        "cargo:rustc-env=NOVA_HOST_TARGET={}",
        std::env::var("TARGET").unwrap()
    );
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "choose_folder",
            "open_external",
            "capture_screen",
            "start_local_codex",
        ]),
    ))
    .expect("Tauri build failed");
}
