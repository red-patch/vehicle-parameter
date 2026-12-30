mod announcements;
mod assets;
mod background;
mod excel;
mod field_surveys;
mod mobile;
mod mobile_relay;
mod pdf_sniff;
mod regulation_fts;
mod regulation_ocr;
mod regulation_verify;
mod regulations;

/// 「设置」菜单项的 id。前端 `useSettingsHotkey` 监听同名事件打开设置面板；
/// id 与事件名分开定义，避免"菜单 id"与"事件名"混成一个约定。
pub const SETTINGS_MENU_ID: &str = "settings";
pub const SETTINGS_EVENT: &str = "open-settings";

/// 「保存视图」菜单项的 id / 事件。⌘S 在 macOS 是系统保留键（无菜单项时
/// WKWebView 会弹"保存页面"对话框），必须由原生菜单消费再转发给前端。
pub const SAVE_VIEW_MENU_ID: &str = "save-view";
pub const SAVE_VIEW_EVENT: &str = "save-view";

/// 「退出」菜单项的 id：替换系统预定义 `.quit()`，以便在手机服务运行中弹窗二次确认（防 ⌘Q 误关）。
#[cfg(target_os = "macos")]
pub const QUIT_MENU_ID: &str = "quit-app";

/// macOS 标准应用菜单：系统预定义项自带加速键（Cmd+Q 退出 / Cmd+W 关窗 /
/// Cmd+M 最小化 / Cmd+H 隐藏 / Cmd+C·V·X·Z·A 编辑）。不配菜单时 macOS 落到
/// 缺加速键的默认菜单，Cmd+W/Q 全部无效——这是「基本快捷键不可用」的根因。
/// 仅 macOS 生效；Windows 保持默认（Alt+F4 等系统行为已可用），
/// Windows 的 Ctrl+, 由前端 `useSettingsHotkey` 直接监听键盘事件兜底。
#[cfg(target_os = "macos")]
fn setup_macos_menu(app: &tauri::AppHandle) -> tauri::Result<()> {
  use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};

  // 自定义项（非系统预定义）：需显式给加速键。放在 App 菜单里符合 macOS 偏好设置惯例。
  let settings_item = MenuItemBuilder::with_id(SETTINGS_MENU_ID, "设置…")
    .accelerator("CmdOrCtrl+,")
    .build(app)?;

  // ⌘S 保存视图：占住系统保留键，避免 WKWebView 弹"保存页面"；转发给前端。
  let save_view_item = MenuItemBuilder::with_id(SAVE_VIEW_MENU_ID, "保存视图")
    .accelerator("CmdOrCtrl+S")
    .build(app)?;

  // ⌘Q 退出：交由 background::request_quit 决定直接退出或提示转为后台运行。
  let quit_item = MenuItemBuilder::with_id(QUIT_MENU_ID, "退出 VPW")
    .accelerator("CmdOrCtrl+Q")
    .build(app)?;

  let app_menu = SubmenuBuilder::new(app, "VPW")
    .about(None)
    .separator()
    .item(&settings_item)
    .separator()
    .hide()
    .hide_others()
    .show_all()
    .separator()
    .item(&quit_item)
    .build()?;

  let file_menu = SubmenuBuilder::new(app, "文件")
    .item(&save_view_item)
    .separator()
    .close_window()
    .build()?;

  let edit_menu = SubmenuBuilder::new(app, "编辑")
    .undo()
    .redo()
    .separator()
    .cut()
    .copy()
    .paste()
    .select_all()
    .build()?;

  let window_menu = SubmenuBuilder::new(app, "窗口")
    .minimize()
    .separator()
    .fullscreen()
    .build()?;

  let menu = MenuBuilder::new(app)
    .items(&[&app_menu, &file_menu, &edit_menu, &window_menu])
    .build()?;

  app.set_menu(menu)?;
  Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    // 单实例必须作为第一个插件注册：重复拉起时直接唤回既有主窗口并退出新进程。
    .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
      background::show_main_window(app);
    }))
    .plugin(tauri_plugin_autostart::init(
      tauri_plugin_autostart::MacosLauncher::LaunchAgent,
      Some(vec!["--background"]),
    ))
    // 菜单项「设置…」被选中 → 通知前端打开设置面板；「退出」走防误关确认。
    .on_menu_event(|app, event| {
      if event.id() == SETTINGS_MENU_ID {
        use tauri::Emitter;
        let _ = app.emit(SETTINGS_EVENT, Option::<&str>::None);
      } else if event.id() == SAVE_VIEW_MENU_ID {
        use tauri::Emitter;
        let _ = app.emit(SAVE_VIEW_EVENT, ());
      } else {
        #[cfg(target_os = "macos")]
        if event.id() == QUIT_MENU_ID {
          background::request_quit(app, false);
        }
      }
    })
    .on_window_event(|window, event| {
      if window.label() == "main" {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
          if background::should_intercept_close() {
            use tauri::Manager;
            api.prevent_close();
            background::hide_main_window(window.app_handle());
          }
        }
      }
    })
    .plugin(
      tauri_plugin_window_state::Builder::new()
        .with_state_flags(
          tauri_plugin_window_state::StateFlags::all()
            - tauri_plugin_window_state::StateFlags::VISIBLE,
        )
        .build(),
    )
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_opener::init())
    .invoke_handler(tauri::generate_handler![
      excel::read_workbook,
      excel::export_xlsx,
      assets::scan_asset_library,
      assets::save_assets_batch,
      assets::commit_assets_batch,
      field_surveys::scan_field_surveys,
      field_surveys::import_field_survey_zip,
      field_surveys::scan_survey_inbox,
      field_surveys::delete_field_survey,
      announcements::scan_announcements,
      announcements::move_to_trash,
      announcements::copy_files_to_clipboard,
      pdf_sniff::scan_pdf_candidates,
      pdf_sniff::cancel_pdf_scan,
      pdf_sniff::probe_downloads,
      mobile::start_mobile_server,
      mobile::set_mobile_public_url,
      mobile::set_mobile_auto_start,
      mobile::set_mobile_preferred_port,
      mobile::set_mobile_server_enabled,
      mobile::set_mobile_allow_lab_writes,
      mobile::mobile_server_status,
      mobile::create_mobile_pairing_code,
      mobile::revoke_mobile_device,
      mobile::revoke_all_mobile_devices,
      mobile::sync_mobile_desktop_context,
      mobile_relay::set_mobile_relay,
      mobile_relay::regenerate_mobile_relay_token,
      background::get_background_settings,
      background::set_background_settings,
      background::sync_last_library_path,
      regulations::read_regulation_sidecar,
      regulations::write_regulation_sidecar,
      regulations::scan_regulations,
      regulations::extract_regulation_hints,
      regulations::inspect_external_regulation_files,
      regulations::archive_regulation_files,
      regulations::migrate_regulation_library,
      regulation_verify::verify_gb_standard,
      regulation_ocr::get_regulation_ocr_config,
      regulation_ocr::save_regulation_ocr_config,
      regulation_ocr::test_regulation_ocr_connection,
      regulation_ocr::estimate_regulation_parse,
      regulation_ocr::enqueue_regulation_parse,
      regulation_ocr::pause_regulation_parse,
      regulation_ocr::resume_regulation_parse,
      regulation_ocr::get_regulation_parse_status,
      regulation_fts::list_regulation_parse_states,
      regulation_fts::sync_regulation_fts_index,
      regulation_fts::cleanup_unreferenced_parsed_cache,
      regulation_fts::search_regulation_fulltext,
      regulation_fts::read_regulation_parsed_pages
    ])
    .setup(|app| {
      mobile::register_app_handle(app.handle().clone());
      background::init(app.handle())?;
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      // 注：曾启用 window-vibrancy 毛玻璃/Mica，实测 transparent 窗口会让
      // WKWebView 退化成非加速合成路径，大型 Table 页面严重掉帧——性能即原生感，移除。
      #[cfg(target_os = "macos")]
      setup_macos_menu(app.handle())?;
      Ok(())
    })
    .build(tauri::generate_context!())
    .expect("error while building tauri application")
    .run(|app_handle, event| match event {
      tauri::RunEvent::ExitRequested { api, code, .. } => {
        if code.is_none() && background::should_prevent_exit() {
          api.prevent_exit();
          background::request_quit(app_handle, false);
        }
      }
      #[cfg(target_os = "macos")]
      tauri::RunEvent::Reopen {
        has_visible_windows,
        ..
      } => {
        if !has_visible_windows {
          background::show_main_window(app_handle);
        }
      }
      _ => {}
    });
}
