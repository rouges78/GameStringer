fn main() {
    // Windows gives the main thread 1 MB of stack. Tauri runs setup and the
    // IPC dispatch on that thread, and while setup builds the splash webview
    // WebView2 pumps messages, so commands invoked by the main window run on
    // top of an already deep stack. In debug builds their futures are large
    // enough to overflow it (STATUS_STACK_OVERFLOW at startup, intermittent).
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        match std::env::var("CARGO_CFG_TARGET_ENV").as_deref() {
            Ok("msvc") => println!("cargo:rustc-link-arg-bins=/STACK:8388608"),
            Ok("gnu") => println!("cargo:rustc-link-arg-bins=-Wl,--stack,8388608"),
            _ => {}
        }
    }
    tauri_build::build()
}
