// Hide the console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Started by TypeToTeX itself, to run the model engine and stop it in time.
    if typetotex_lib::engine::launched_as_guard() {
        typetotex_lib::engine::guard();
        return;
    }
    // Started by Chrome for the TypeToTeX extension: serve it instead of opening a window.
    if typetotex_lib::host::launched_by_browser() {
        typetotex_lib::host::run();
        return;
    }
    typetotex_lib::run()
}
