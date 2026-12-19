mod commands;
mod fsutil;
mod media;
mod paths;
mod settings;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(media::ExportState::default())
        .invoke_handler(tauri::generate_handler![
            commands::settings_load,
            commands::settings_save,
            commands::default_directories,
            commands::project_write_atomic,
            commands::recovery_write,
            commands::recovery_read,
            commands::recovery_clear,
            commands::backup_write,
            commands::cache_clear,
            commands::models_list,
            commands::log_append,
            media::media_probe,
            media::media_thumbnail,
            media::media_waveform,
            media::media_encoders,
            media::export_mp4,
            media::export_cancel,
        ])
        .run(tauri::generate_context!())
        .expect("VideoStudio 启动失败");
}
