//! 桌面端后台模式、菜单栏 / 系统托盘与防误关控制
//!
//! 设计依据：`docs/plans/2026-11-30-background-mode-design.md`、
//! `docs/adr/0004-read-only-remote-access-surface.md`。
//!
//! 核心职责：
//! 1. **关闭拦截**：按本机配置（默认「仅手机服务运行中转后台」）决定关窗时隐藏还是退出；
//! 2. **退出保护**：手机服务运行中主动退出（如 `⌘Q`）时弹原生确认，默认选项为「转为后台运行」；
//! 3. **托盘 / 菜单栏常驻**：实时展示手机查看与中继状态，提供「显示主窗口 / 暂停或恢复 / 设置 / 彻底退出」；
//! 4. **本机持久化**：偏好落盘在 `appDataDir/app_behavior.json`，独立于资产库目录。

use crate::mobile::MobileTraySnapshot;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
#[cfg(not(target_os = "macos"))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_autostart::ManagerExt as AutostartManagerExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};

const BEHAVIOR_FILE: &str = "app_behavior.json";

const TRAY_ID: &str = "vpw-tray";
const TRAY_STATUS_ID: &str = "tray-status";
const TRAY_SHOW_ID: &str = "tray-show";
const TRAY_COPY_URL_ID: &str = "tray-copy-url";
const TRAY_TOGGLE_MOBILE_ID: &str = "tray-toggle-mobile";
const TRAY_OPEN_SETTINGS_ID: &str = "tray-open-settings";
const TRAY_QUIT_ID: &str = "tray-quit";

pub const MOBILE_URL_COPIED_EVENT: &str = "mobile-url-copied";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MobileUrlCopiedPayload {
    kind: &'static str,
    url: String,
}

const QUIT_BG_LABEL: &str = "转为后台运行";
const QUIT_FORCE_LABEL: &str = "仍要退出";
const QUIT_CANCEL_LABEL: &str = "取消";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum CloseBehavior {
    #[default]
    Smart,
    Always,
    Exit,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BackgroundConfig {
    pub close_behavior: CloseBehavior,
    pub confirm_quit_when_mobile_running: bool,
    pub hide_dock_when_hidden: bool,
    pub last_library_path: Option<String>,
}

impl Default for BackgroundConfig {
    fn default() -> Self {
        Self {
            close_behavior: CloseBehavior::Smart,
            confirm_quit_when_mobile_running: true,
            hide_dock_when_hidden: false,
            last_library_path: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundSettingsView {
    pub close_behavior: CloseBehavior,
    pub confirm_quit_when_mobile_running: bool,
    pub hide_dock_when_hidden: bool,
    pub auto_launch: bool,
    pub auto_launch_supported: bool,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundSettingsPatch {
    pub close_behavior: Option<CloseBehavior>,
    pub confirm_quit_when_mobile_running: Option<bool>,
    pub hide_dock_when_hidden: Option<bool>,
    pub auto_launch: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QuitDialogAction {
    GoBackground,
    ForceQuit,
    Cancel,
}

struct TrayHandles {
    tray: TrayIcon<Wry>,
    status_item: MenuItem<Wry>,
    copy_url_item: MenuItem<Wry>,
    toggle_item: MenuItem<Wry>,
}

static APP_HANDLE: OnceLock<AppHandle<Wry>> = OnceLock::new();
static CONFIG_PATH: OnceLock<PathBuf> = OnceLock::new();
static CONFIG: OnceLock<Mutex<BackgroundConfig>> = OnceLock::new();
static TRAY_HANDLES: OnceLock<Mutex<Option<TrayHandles>>> = OnceLock::new();
static ALLOW_EXIT: AtomicBool = AtomicBool::new(false);
static QUIT_CONFIRM_OPEN: AtomicBool = AtomicBool::new(false);

fn config_slot() -> &'static Mutex<BackgroundConfig> {
    CONFIG.get_or_init(|| Mutex::new(BackgroundConfig::default()))
}

fn tray_slot() -> &'static Mutex<Option<TrayHandles>> {
    TRAY_HANDLES.get_or_init(|| Mutex::new(None))
}

fn current_config() -> BackgroundConfig {
    config_slot()
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

fn load_config_from_disk(path: &Path) -> BackgroundConfig {
    let Ok(text) = std::fs::read_to_string(path) else {
        return BackgroundConfig::default();
    };
    serde_json::from_str(&text).unwrap_or_default()
}

fn save_config_to_disk(path: &Path, cfg: &BackgroundConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建配置目录失败: {e}"))?;
    }
    let json = serde_json::to_string_pretty(cfg).map_err(|e| format!("序列化行为配置失败: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json).map_err(|e| format!("写入行为配置临时文件失败: {e}"))?;
    if let Err(e) = std::fs::rename(&tmp, path) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("保存行为配置失败: {e}"));
    }
    Ok(())
}

// ============================================================
// 纯判定与文案函数（全覆盖单元测试）
// ============================================================

pub fn should_hide_on_close(
    cfg: &BackgroundConfig,
    snap: &MobileTraySnapshot,
    allow_exit: bool,
) -> bool {
    if allow_exit {
        return false;
    }
    match cfg.close_behavior {
        CloseBehavior::Exit => false,
        CloseBehavior::Always => true,
        CloseBehavior::Smart => snap.running && !snap.paused,
    }
}

pub fn should_confirm_quit(
    cfg: &BackgroundConfig,
    snap: &MobileTraySnapshot,
    force: bool,
) -> bool {
    !force && cfg.confirm_quit_when_mobile_running && snap.running && !snap.paused
}

pub fn format_tray_status_line(snap: &MobileTraySnapshot) -> String {
    if !snap.running {
        return "● 手机查看未启动".to_string();
    }
    if snap.paused {
        return "● 手机已暂停".to_string();
    }
    if snap.relay_enabled {
        let relay_desc = match snap.relay_state.as_str() {
            "connected" => "中继已连接",
            "connecting" => "中继连接中…",
            "error" => "中继连接异常",
            _ => "中继待连接",
        };
        return format!("● 手机已开放 · {relay_desc}");
    }
    if snap
        .public_url
        .as_deref()
        .map(str::trim)
        .is_some_and(|u| !u.is_empty())
    {
        return "● 手机已开放 · 外部隧道".to_string();
    }
    "● 仅本机运行 · 未配公网通道".to_string()
}

pub fn format_tray_tooltip(snap: &MobileTraySnapshot) -> String {
    if !snap.running {
        return "整车产品工作台 VPW · 手机查看未启动".to_string();
    }
    if snap.paused {
        return "整车产品工作台 VPW · 手机查看已暂停".to_string();
    }
    if snap.relay_enabled {
        let relay_desc = match snap.relay_state.as_str() {
            "connected" => "中继已连接",
            "connecting" => "中继连接中…",
            "error" => "中继异常",
            _ => "中继待连接",
        };
        return format!("整车产品工作台 VPW · 手机已开放（{relay_desc}）");
    }
    if snap
        .public_url
        .as_deref()
        .map(str::trim)
        .is_some_and(|u| !u.is_empty())
    {
        return "整车产品工作台 VPW · 手机已开放（外部隧道）".to_string();
    }
    "整车产品工作台 VPW · 仅本机运行（未配公网通道）".to_string()
}

/// 托盘「一键复制地址」菜单项文案与目标地址（无可用地址时禁用菜单）
pub fn tray_copy_url_action(snap: &MobileTraySnapshot) -> (String, Option<(&'static str, String)>) {
    if let Some(url) = snap
        .public_url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty())
    {
        let normalized = format!("{}/", url.trim_end_matches('/'));
        return ("复制手机访问地址".to_string(), Some(("mobile", normalized)));
    }
    if snap.running {
        if let Some(port) = snap.port {
            return (
                format!("复制隧道转发地址 (127.0.0.1:{port})"),
                Some(("tunnel", format!("http://127.0.0.1:{port}"))),
            );
        }
    }
    ("复制手机访问地址（服务未启动）".to_string(), None)
}

pub fn toggle_mobile_label(snap: &MobileTraySnapshot) -> &'static str {
    if !snap.running {
        "启动手机查看服务"
    } else if snap.paused {
        "恢复手机访问"
    } else {
        "暂停手机访问"
    }
}

pub fn parse_quit_dialog_action(res: &MessageDialogResult) -> QuitDialogAction {
    match res {
        MessageDialogResult::Yes => QuitDialogAction::GoBackground,
        MessageDialogResult::No => QuitDialogAction::ForceQuit,
        MessageDialogResult::Custom(label) if label == QUIT_BG_LABEL => {
            QuitDialogAction::GoBackground
        }
        MessageDialogResult::Custom(label) if label == QUIT_FORCE_LABEL => {
            QuitDialogAction::ForceQuit
        }
        _ => QuitDialogAction::Cancel,
    }
}

// ============================================================
// 窗口显隐、Dock 策略与退出控制
// ============================================================

pub fn should_intercept_close() -> bool {
    let cfg = current_config();
    let snap = crate::mobile::tray_snapshot();
    should_hide_on_close(&cfg, &snap, ALLOW_EXIT.load(Ordering::SeqCst))
}

pub fn should_prevent_exit() -> bool {
    if ALLOW_EXIT.load(Ordering::SeqCst) {
        return false;
    }
    should_intercept_close()
}

pub fn show_main_window(app: &AppHandle<Wry>) {
    #[cfg(target_os = "macos")]
    {
        let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn hide_main_window(app: &AppHandle<Wry>) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.hide();
    }
    #[cfg(target_os = "macos")]
    {
        let cfg = current_config();
        if cfg.hide_dock_when_hidden {
            let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
        }
    }
}

pub fn force_exit(app: &AppHandle<Wry>) {
    ALLOW_EXIT.store(true, Ordering::SeqCst);
    app.exit(0);
}

pub fn request_quit(app: &AppHandle<Wry>, force: bool) {
    let cfg = current_config();
    let snap = crate::mobile::tray_snapshot();
    if !should_confirm_quit(&cfg, &snap, force) {
        force_exit(app);
        return;
    }

    if QUIT_CONFIRM_OPEN
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        show_main_window(app);
        return;
    }

    let handle = app.clone();
    app.dialog()
        .message("手机查看服务正在运行，直接退出会导致手机端立刻断开连接。建议转为后台运行以保持手机随时可访问。")
        .title("手机查看服务正在运行")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::YesNoCancelCustom(
            QUIT_BG_LABEL.to_string(),
            QUIT_FORCE_LABEL.to_string(),
            QUIT_CANCEL_LABEL.to_string(),
        ))
        .show_with_result(move |res| {
            QUIT_CONFIRM_OPEN.store(false, Ordering::SeqCst);
            match parse_quit_dialog_action(&res) {
                QuitDialogAction::GoBackground => {
                    let h = handle.clone();
                    let _ = handle.run_on_main_thread(move || {
                        hide_main_window(&h);
                    });
                }
                QuitDialogAction::ForceQuit => {
                    force_exit(&handle);
                }
                QuitDialogAction::Cancel => {}
            }
        });
}

// ============================================================
// 托盘创建与状态刷新
// ============================================================

fn build_tray(app: &AppHandle<Wry>) -> tauri::Result<()> {
    let snap = crate::mobile::tray_snapshot();
    let (copy_label, copy_target) = tray_copy_url_action(&snap);

    let status_item = MenuItem::with_id(
        app,
        TRAY_STATUS_ID,
        format_tray_status_line(&snap),
        false,
        None::<&str>,
    )?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let show_item = MenuItem::with_id(app, TRAY_SHOW_ID, "显示主窗口", true, None::<&str>)?;
    let copy_url_item = MenuItem::with_id(
        app,
        TRAY_COPY_URL_ID,
        copy_label,
        copy_target.is_some(),
        None::<&str>,
    )?;
    let toggle_item = MenuItem::with_id(
        app,
        TRAY_TOGGLE_MOBILE_ID,
        toggle_mobile_label(&snap),
        true,
        None::<&str>,
    )?;
    let settings_item = MenuItem::with_id(
        app,
        TRAY_OPEN_SETTINGS_ID,
        "打开手机查看设置…",
        true,
        None::<&str>,
    )?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, TRAY_QUIT_ID, "彻底退出 VPW", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &status_item,
            &sep1,
            &show_item,
            &copy_url_item,
            &toggle_item,
            &settings_item,
            &sep2,
            &quit_item,
        ],
    )?;

    #[cfg(target_os = "macos")]
    let icon = Image::from_bytes(include_bytes!("../icons/tray-template.png"))?;
    #[cfg(not(target_os = "macos"))]
    let icon = Image::from_bytes(include_bytes!("../icons/32x32.png"))?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .menu(&menu)
        .tooltip(format_tray_tooltip(&snap));

    #[cfg(target_os = "macos")]
    {
        builder = builder
            .icon_as_template(true)
            .show_menu_on_left_click(true);
    }

    #[cfg(not(target_os = "macos"))]
    {
        builder = builder
            .show_menu_on_left_click(false)
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show_main_window(tray.app_handle());
                }
            });
    }

    let tray = builder
        .on_menu_event(|app, event| match event.id().as_ref() {
            TRAY_SHOW_ID => show_main_window(app),
            TRAY_COPY_URL_ID => handle_tray_copy_url(app),
            TRAY_TOGGLE_MOBILE_ID => handle_tray_toggle_mobile(app),
            TRAY_OPEN_SETTINGS_ID => {
                show_main_window(app);
                let _ = app.emit(crate::SETTINGS_EVENT, Some("mobile"));
            }
            TRAY_QUIT_ID => request_quit(app, true),
            _ => {}
        })
        .build(app)?;

    if let Ok(mut slot) = tray_slot().lock() {
        *slot = Some(TrayHandles {
            tray,
            status_item,
            copy_url_item,
            toggle_item,
        });
    }
    Ok(())
}

fn copy_text_to_clipboard(text: &str) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    #[cfg(target_os = "macos")]
    {
        let mut child = Command::new("pbcopy")
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|e| format!("无法启动 pbcopy: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(text.as_bytes())
                .map_err(|e| format!("写入剪贴板失败: {e}"))?;
        }
        let status = child.wait().map_err(|e| format!("pbcopy 执行失败: {e}"))?;
        if !status.success() {
            return Err("pbcopy 返回异常状态".to_string());
        }
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut child = Command::new("clip")
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|e| format!("无法启动 clip: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(text.as_bytes())
                .map_err(|e| format!("写入剪贴板失败: {e}"))?;
        }
        let status = child.wait().map_err(|e| format!("clip 执行失败: {e}"))?;
        if !status.success() {
            return Err("clip 返回异常状态".to_string());
        }
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        for (bin, args) in [
            ("wl-copy", &[][..]),
            ("xclip", &["-selection", "clipboard"][..]),
            ("xsel", &["--clipboard", "--input"][..]),
        ] {
            if let Ok(mut child) = Command::new(bin).args(args).stdin(Stdio::piped()).spawn() {
                if let Some(mut stdin) = child.stdin.take() {
                    let _ = stdin.write_all(text.as_bytes());
                }
                if child.wait().is_ok_and(|s| s.success()) {
                    return Ok(());
                }
            }
        }
        Err("未找到可用的系统剪贴板工具".to_string())
    }
}

fn handle_tray_copy_url(app: &AppHandle<Wry>) {
    let snap = crate::mobile::tray_snapshot();
    let (_, Some((kind, url))) = tray_copy_url_action(&snap) else {
        return;
    };
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if copy_text_to_clipboard(&url).is_ok() {
            let _ = handle.emit(
                MOBILE_URL_COPIED_EVENT,
                MobileUrlCopiedPayload { kind, url },
            );
        }
    });
}

fn handle_tray_toggle_mobile(app: &AppHandle<Wry>) {
    let snap = crate::mobile::tray_snapshot();
    if snap.running {
        let next_enabled = snap.paused;
        tauri::async_runtime::spawn(async move {
            let _ = crate::mobile::set_mobile_server_enabled(next_enabled).await;
        });
        return;
    }

    let lib_path = crate::mobile::current_library_path()
        .map(|p| p.to_string_lossy().to_string())
        .or_else(|| current_config().last_library_path);

    if let Some(path) = lib_path.filter(|p| !p.trim().is_empty()) {
        tauri::async_runtime::spawn(async move {
            let _ = crate::mobile::start_mobile_server(path).await;
        });
    } else {
        show_main_window(app);
        let _ = app.emit(crate::SETTINGS_EVENT, Some("mobile"));
    }
}

pub fn refresh_tray_status() {
    let Some(app) = APP_HANDLE.get() else {
        return;
    };
    let snap = crate::mobile::tray_snapshot();
    let status_text = format_tray_status_line(&snap);
    let (copy_label, copy_target) = tray_copy_url_action(&snap);
    let copy_enabled = copy_target.is_some();
    let toggle_text = toggle_mobile_label(&snap).to_string();
    let tooltip_text = format_tray_tooltip(&snap);

    let _ = app.run_on_main_thread(move || {
        if let Ok(slot) = tray_slot().lock() {
            if let Some(handles) = slot.as_ref() {
                let _ = handles.status_item.set_text(&status_text);
                let _ = handles.copy_url_item.set_text(&copy_label);
                let _ = handles.copy_url_item.set_enabled(copy_enabled);
                let _ = handles.toggle_item.set_text(&toggle_text);
                let _ = handles.tray.set_tooltip(Some(&tooltip_text));
            }
        }
    });
}

// ============================================================
// 初始化与配置同步
// ============================================================

pub fn record_last_library_path(dir: &Path) {
    let normalized = dir.to_string_lossy().trim().to_string();
    if normalized.is_empty() {
        return;
    }
    let updated = {
        let Ok(mut g) = config_slot().lock() else {
            return;
        };
        if g.last_library_path.as_deref() == Some(normalized.as_str()) {
            None
        } else {
            g.last_library_path = Some(normalized);
            Some(g.clone())
        }
    };
    if let (Some(cfg), Some(path)) = (updated, CONFIG_PATH.get()) {
        let _ = save_config_to_disk(path, &cfg);
    }
}

pub fn init(app: &AppHandle<Wry>) -> tauri::Result<()> {
    let _ = APP_HANDLE.set(app.clone());

    if let Ok(app_data_dir) = app.path().app_data_dir() {
        let cfg_path = app_data_dir.join(BEHAVIOR_FILE);
        let loaded = load_config_from_disk(&cfg_path);
        if let Ok(mut g) = config_slot().lock() {
            *g = loaded;
        }
        let _ = CONFIG_PATH.set(cfg_path);
    }

    build_tray(app)?;
    refresh_tray_status();

    let start_in_background = std::env::args().any(|arg| arg == "--background");
    if start_in_background {
        #[cfg(target_os = "macos")]
        {
            if current_config().hide_dock_when_hidden {
                let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }
        }
        if let Some(lib_path) = current_config().last_library_path {
            let dir = PathBuf::from(lib_path);
            tauri::async_runtime::spawn(async move {
                crate::mobile::auto_start_if_eligible(dir).await;
            });
        }
    } else {
        show_main_window(app);
    }

    Ok(())
}

fn build_settings_view(app: &AppHandle<Wry>, cfg: &BackgroundConfig) -> BackgroundSettingsView {
    let (auto_launch, auto_launch_supported) = match app.autolaunch().is_enabled() {
        Ok(enabled) => (enabled, true),
        Err(_) => (false, false),
    };
    BackgroundSettingsView {
        close_behavior: cfg.close_behavior,
        confirm_quit_when_mobile_running: cfg.confirm_quit_when_mobile_running,
        hide_dock_when_hidden: cfg.hide_dock_when_hidden,
        auto_launch,
        auto_launch_supported,
    }
}

#[tauri::command]
pub async fn get_background_settings(app: AppHandle<Wry>) -> Result<BackgroundSettingsView, String> {
    let cfg = current_config();
    Ok(build_settings_view(&app, &cfg))
}

#[tauri::command]
pub async fn set_background_settings(
    app: AppHandle<Wry>,
    patch: BackgroundSettingsPatch,
) -> Result<BackgroundSettingsView, String> {
    if let Some(enabled) = patch.auto_launch {
        let manager = app.autolaunch();
        if enabled {
            manager
                .enable()
                .map_err(|e| format!("开启开机自启失败: {e}"))?;
        } else {
            manager
                .disable()
                .map_err(|e| format!("关闭开机自启失败: {e}"))?;
        }
    }

    let next_cfg = {
        let mut g = config_slot()
            .lock()
            .map_err(|_| "内部行为配置状态不可用".to_string())?;
        if let Some(behavior) = patch.close_behavior {
            g.close_behavior = behavior;
        }
        if let Some(confirm) = patch.confirm_quit_when_mobile_running {
            g.confirm_quit_when_mobile_running = confirm;
        }
        if let Some(hide_dock) = patch.hide_dock_when_hidden {
            g.hide_dock_when_hidden = hide_dock;
        }
        g.clone()
    };

    if let Some(path) = CONFIG_PATH.get() {
        save_config_to_disk(path, &next_cfg)?;
    }

    #[cfg(target_os = "macos")]
    {
        let main_visible = app
            .get_webview_window("main")
            .and_then(|w| w.is_visible().ok())
            .unwrap_or(true);
        if !main_visible {
            let policy = if next_cfg.hide_dock_when_hidden {
                tauri::ActivationPolicy::Accessory
            } else {
                tauri::ActivationPolicy::Regular
            };
            let _ = app.set_activation_policy(policy);
        }
    }

    refresh_tray_status();
    Ok(build_settings_view(&app, &next_cfg))
}

#[tauri::command]
pub async fn sync_last_library_path(library_path: Option<String>) -> Result<(), String> {
    let cleaned = library_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let updated = {
        let mut g = config_slot()
            .lock()
            .map_err(|_| "内部行为配置状态不可用".to_string())?;
        if g.last_library_path == cleaned {
            None
        } else {
            g.last_library_path = cleaned;
            Some(g.clone())
        }
    };

    if let (Some(cfg), Some(path)) = (updated, CONFIG_PATH.get()) {
        save_config_to_disk(path, &cfg)?;
    }
    Ok(())
}

// ============================================================
// 单元测试
// ============================================================

#[cfg(test)]
mod tests {
    use super::*;

    fn snap_off() -> MobileTraySnapshot {
        MobileTraySnapshot::default()
    }

    fn snap_running() -> MobileTraySnapshot {
        MobileTraySnapshot {
            running: true,
            paused: false,
            port: Some(17890),
            relay_enabled: true,
            relay_state: "connected".to_string(),
            device_count: 1,
            public_url: Some("https://relay.example.com/c/abc".to_string()),
        }
    }

    fn snap_paused() -> MobileTraySnapshot {
        MobileTraySnapshot {
            running: true,
            paused: true,
            port: Some(17890),
            relay_enabled: false,
            relay_state: "disabled".to_string(),
            device_count: 1,
            public_url: None,
        }
    }

    #[test]
    fn close_policy_matrix_matches_spec() {
        let smart = BackgroundConfig {
            close_behavior: CloseBehavior::Smart,
            ..Default::default()
        };
        assert!(!should_hide_on_close(&smart, &snap_off(), false));
        assert!(should_hide_on_close(&smart, &snap_running(), false));
        assert!(!should_hide_on_close(&smart, &snap_paused(), false));
        assert!(!should_hide_on_close(&smart, &snap_running(), true));

        let always = BackgroundConfig {
            close_behavior: CloseBehavior::Always,
            ..Default::default()
        };
        assert!(should_hide_on_close(&always, &snap_off(), false));
        assert!(should_hide_on_close(&always, &snap_running(), false));
        assert!(should_hide_on_close(&always, &snap_paused(), false));
        assert!(!should_hide_on_close(&always, &snap_running(), true));

        let exit = BackgroundConfig {
            close_behavior: CloseBehavior::Exit,
            ..Default::default()
        };
        assert!(!should_hide_on_close(&exit, &snap_off(), false));
        assert!(!should_hide_on_close(&exit, &snap_running(), false));
        assert!(!should_hide_on_close(&exit, &snap_paused(), false));
        assert!(!should_hide_on_close(&exit, &snap_running(), true));
    }

    #[test]
    fn confirm_quit_only_when_enabled_not_forced_and_mobile_active() {
        let cfg = BackgroundConfig::default();
        assert!(should_confirm_quit(&cfg, &snap_running(), false));
        assert!(!should_confirm_quit(&cfg, &snap_running(), true));
        assert!(!should_confirm_quit(&cfg, &snap_off(), false));
        assert!(!should_confirm_quit(&cfg, &snap_paused(), false));

        let no_confirm = BackgroundConfig {
            confirm_quit_when_mobile_running: false,
            ..Default::default()
        };
        assert!(!should_confirm_quit(&no_confirm, &snap_running(), false));
    }

    #[test]
    fn quit_dialog_action_parses_custom_and_standard_results() {
        assert_eq!(
            parse_quit_dialog_action(&MessageDialogResult::Yes),
            QuitDialogAction::GoBackground
        );
        assert_eq!(
            parse_quit_dialog_action(&MessageDialogResult::Custom(QUIT_BG_LABEL.to_string())),
            QuitDialogAction::GoBackground
        );
        assert_eq!(
            parse_quit_dialog_action(&MessageDialogResult::No),
            QuitDialogAction::ForceQuit
        );
        assert_eq!(
            parse_quit_dialog_action(&MessageDialogResult::Custom(QUIT_FORCE_LABEL.to_string())),
            QuitDialogAction::ForceQuit
        );
        assert_eq!(
            parse_quit_dialog_action(&MessageDialogResult::Cancel),
            QuitDialogAction::Cancel
        );
        assert_eq!(
            parse_quit_dialog_action(&MessageDialogResult::Custom(QUIT_CANCEL_LABEL.to_string())),
            QuitDialogAction::Cancel
        );
    }

    #[test]
    fn tray_labels_and_tooltips_reflect_mobile_state() {
        let off = snap_off();
        assert_eq!(format_tray_status_line(&off), "● 手机查看未启动");
        assert_eq!(toggle_mobile_label(&off), "启动手机查看服务");
        assert!(format_tray_tooltip(&off).contains("未启动"));

        let paused = snap_paused();
        assert_eq!(format_tray_status_line(&paused), "● 手机已暂停");
        assert_eq!(toggle_mobile_label(&paused), "恢复手机访问");
        assert!(format_tray_tooltip(&paused).contains("已暂停"));

        let relay_ok = snap_running();
        assert_eq!(format_tray_status_line(&relay_ok), "● 手机已开放 · 中继已连接");
        assert_eq!(toggle_mobile_label(&relay_ok), "暂停手机访问");
        assert!(format_tray_tooltip(&relay_ok).contains("中继已连接"));
        assert_eq!(
            tray_copy_url_action(&relay_ok),
            (
                "复制手机访问地址".to_string(),
                Some(("mobile", "https://relay.example.com/c/abc/".to_string()))
            )
        );

        let tunnel_ok = MobileTraySnapshot {
            running: true,
            paused: false,
            port: Some(17890),
            relay_enabled: false,
            relay_state: "disabled".to_string(),
            device_count: 1,
            public_url: Some("https://vp.example.com/".to_string()),
        };
        assert_eq!(format_tray_status_line(&tunnel_ok), "● 手机已开放 · 外部隧道");
        assert!(format_tray_tooltip(&tunnel_ok).contains("外部隧道"));
        assert_eq!(
            tray_copy_url_action(&tunnel_ok),
            (
                "复制手机访问地址".to_string(),
                Some(("mobile", "https://vp.example.com/".to_string()))
            )
        );

        let local_only = MobileTraySnapshot {
            running: true,
            paused: false,
            port: Some(17890),
            relay_enabled: false,
            relay_state: "disabled".to_string(),
            device_count: 0,
            public_url: None,
        };
        assert_eq!(
            format_tray_status_line(&local_only),
            "● 仅本机运行 · 未配公网通道"
        );
        assert!(format_tray_tooltip(&local_only).contains("未配公网通道"));
        assert_eq!(
            tray_copy_url_action(&local_only),
            (
                "复制隧道转发地址 (127.0.0.1:17890)".to_string(),
                Some(("tunnel", "http://127.0.0.1:17890".to_string()))
            )
        );
        assert_eq!(
            tray_copy_url_action(&off),
            ("复制手机访问地址（服务未启动）".to_string(), None)
        );
    }

    #[test]
    fn background_config_defaults_and_partial_json_deserialize() {
        let def = BackgroundConfig::default();
        assert_eq!(def.close_behavior, CloseBehavior::Smart);
        assert!(def.confirm_quit_when_mobile_running);
        assert!(!def.hide_dock_when_hidden);
        assert_eq!(def.last_library_path, None);

        let partial: BackgroundConfig =
            serde_json::from_str(r#"{"closeBehavior":"always"}"#).unwrap();
        assert_eq!(partial.close_behavior, CloseBehavior::Always);
        assert!(partial.confirm_quit_when_mobile_running);
        assert!(!partial.hide_dock_when_hidden);
        assert_eq!(partial.last_library_path, None);
    }
}
