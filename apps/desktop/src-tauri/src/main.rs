// 桌面端入口：仅调用 lib.rs 中的 run()。
// 文件对话框与文件读写能力由 lib.rs 注册的 dialog/fs 插件提供（见 docs/architecture.md ADR-009）。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    videostudio_desktop_lib::run()
}
