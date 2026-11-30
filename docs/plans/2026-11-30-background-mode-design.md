# 桌面端后台模式与防误关设计方案

> **日期**：2026-11-30 ｜ **状态**：已实施
>
> **前置文档**：
> - [ADR-0004 只读远程访问面](../adr/0004-read-only-remote-access-surface.md)（三条红线：只绑 `127.0.0.1`、严格只读、每设备长期令牌，以及显眼的暴露态指示与一键关断）
> - [ADR-0005 自建中继（alma-relay）](../adr/0005-self-hosted-relay-for-mobile.md)（桌面出站 WSS、手机经 `/c/<token>/` 接入）
> - [2026-11-22 手机查看 2.0 设计方案](2026-11-22-mobile-viewer-v2-design.md)

---

## 1. 背景与目标

手机只读服务（`src-tauri/src/mobile.rs`）与自建中继客户端（`src-tauri/src/mobile_relay.rs`）运行在桌面端 Rust 进程内。日常使用中存在三类导致手机端突然断连的痛点：
1. 关闭桌面窗口（点击关闭按钮、`⌘W`、`Alt+F4`）直接销毁窗口并终止进程；
2. macOS 习惯性按 `⌘Q` 或通过 `⌘Tab` 误退出程序；
3. 重启电脑后忘记打开桌面端，或 Windows 下重复双击桌面图标启动第二个实例触发端口/状态冲突。

本方案在不改动 ADR-0004 三条红线的前提下，为桌面端补齐「**后台模式与防误关**」闭环。

---

## 2. 防误关三道防线

| 场景 | 行为 |
|---|---|
| 关闭主窗口（关闭按钮 / `⌘W` / `Alt+F4`） | 按关闭策略判定：默认「仅手机服务运行中转后台（`smart`）」；满足条件时拦截关闭，改为隐藏主窗口并保留前端工作区状态 |
| 主动退出（macOS `⌘Q` / 菜单栏「退出」） | 若开启「退出前二次确认」且手机服务正在运行（未暂停），弹出原生确认对话框，默认选项为「转为后台运行」，次选「仍要退出」与「取消」；从托盘点「彻底退出 VPW」直接退出 |
| 重启与重复唤醒 | 支持「开机自动在后台启动」（以 `--background` 静默驻留托盘并按条件自动拉起手机服务与中继）；接入单实例插件，重复启动直接唤回已有主窗口 |

---

## 3. 顶部菜单栏（macOS）/ 系统托盘（Windows）

- **菜单结构**：
  1. 状态行（禁用态，实时反映 `手机已开放 · 中继已连接` / `手机已暂停` / `手机查看未启动`）
  2. 分隔线
  3. `显示主窗口`（Windows 左键单击图标直接唤回；macOS 点击菜单项）
  4. `暂停手机访问` / `恢复手机访问` / `启动手机查看服务`（随状态切换，免开主窗口即可一键关断）
  5. `打开手机查看设置…`（唤回主窗口并直达「设置 → 手机查看」）
  6. 分隔线
  7. `彻底退出 VPW`（跳过关窗拦截直接退出）
- **图标规范**：macOS 使用 `src-tauri/icons/tray-template.png` 单色 Template 图标（自动适配浅/深色菜单栏）；Windows/Linux 使用 `32x32.png`。
- **Tooltip**：同步显示实时状态摘要。
- **macOS Dock 策略**：提供「转入后台时隐藏程序坞（Dock）图标」开关（默认关闭）；开启后在隐藏主窗口时切换为 `ActivationPolicy::Accessory`，唤回窗口时切回 `ActivationPolicy::Regular`。

---

## 4. 本机配置持久化与避坑设计

### 4.1 持久化位置：`appDataDir/app_behavior.json`
后台行为与开机自启属于**本机桌面行为偏好**，不写入 `{资产库}/_mobile_config.json`（资产库可能多机同步或随时切换），也不放进前端 `localStorage`（`--background` 静默启动时 Rust 需在 WebView 渲染前读取配置）。

```json
{
  "closeBehavior": "smart",
  "confirmQuitWhenMobileRunning": true,
  "hideDockWhenHidden": false,
  "lastLibraryPath": "/path/to/library"
}
```

- `closeBehavior`：`smart`（默认，仅手机服务运行且未暂停时转后台）｜ `always`（始终转后台）｜ `exit`（直接退出）。
- `lastLibraryPath`：前端切换资产库或启动手机服务时同步写入；`--background` 启动时 Rust 在 `setup()` 中读取并异步调用 `mobile::auto_start_if_eligible`，不依赖隐藏 WebView 挂载。

### 4.2 关键技术避坑
1. **`tauri-plugin-window-state` 显隐冲突**：排除 `StateFlags::VISIBLE`，且 `tauri.conf.json` 主窗口默认 `"visible": false`，由 `background::init` 根据是否带 `--background` 决定是否显示，避免正常启动隐身或后台启动闪窗。
2. **线程安全**：`notify_status_changed` 可能从 HTTP 或中继后台线程触发，托盘菜单与 Tooltip 更新统一通过 `app.run_on_main_thread(...)` 调度，且绝不嵌套持锁。
3. **插件注册顺序**：`tauri-plugin-single-instance` 作为第一个插件注册，确保新实例在初始化端口前即被拦截并转发唤回信号。
4. **系统休眠边界**：电脑合盖或进入深度睡眠时操作系统会暂停网络与进程，唤醒后中继会自动重连；界面提供简明提示，不默认阻止系统休眠以免额外耗电。

---

## 5. 变更文件清单

- Rust 后端：`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`src-tauri/src/background.rs`、`src-tauri/src/mobile.rs`、`src-tauri/src/lib.rs`
- 图标资源：`src-tauri/icons/tray-template.svg`、`src-tauri/icons/tray-template.png`
- 前端设置与联调：`src/constants/copy.ts`、`src/components/Settings/useSettingsHotkey.ts`、`src/components/Layout/MobileStatusPill.tsx`、`src/components/Settings/sections/BackgroundModeCard.tsx`、`src/components/Settings/sections/MobileSection.tsx`、`scripts/dev-mock/tauri-mock.js`、`src/components/Settings/__tests__/BackgroundModeCard.test.tsx`
