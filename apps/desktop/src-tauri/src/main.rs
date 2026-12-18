// 阶段 1：仅启动 Tauri 外壳并加载前端构建产物。
// 阶段 2 起在此注册文件对话框、媒体探测与导出等命令（见 docs/architecture.md ADR-009）。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    videostudio_desktop_lib::run()
}
