# VPW 下一代设计 Token 规范（v5 · 精工曜蓝 Pro）与两阶段实施蓝图

> 状态：最终定稿（EGM Goldfish 4 轮评审、连续 2 轮零 Critical/Major 收敛通过，就绪启动 Phase 1 实施）  
> 适用范围：整车产品工作台（VPW）桌面端（Tauri + React 19 + AntD v6 + Tailwind v3）、移动端独立构建（`vite.mobile.config.ts` + `src/mobile/mobile.css`）、动力制动 SVG 图谱与离线 HTML 报告、车型设计器 CAD/3D 画布  
> 前置基线：曜蓝 Obsidian Blue v4.1 / v4.2（`docs/design-v4-obsidian-blue/`、`src/index.css`、`src/theme/themeConfig.ts`）

## 1. 决策总览（Locked Decisions）

| 决策维度 | 锁定方案 | 核心理由 |
|---|---|---|
| **1. 升级驱动力** | **架构收敛 + 视觉/交互双升级（两阶段落地）** | Phase 1 一次收敛 5 端 SSOT 与 v5 色值底座（零布局/密度破坏），Phase 2 落地密度联动、光学材质、状态文法与硬编码清零 |
| **2. 覆盖边界** | **5 端全量同源**（① Desktop CSS/Tailwind、② AntD v6、③ Mobile Viewer、④ Dynamics Chart & 离线 HTML 报告、⑤ CAD/3D 视口 UI） | 消除移动端与图谱/CAD 的色值割裂；离线 HTML 报告归属第 ④ 端，通过静态 Hex 对象零 `var(--*)` 接入 |
| **3. SSOT 工程形态** | **`src/design-tokens/` 纯 ESM 数据源（`.js` + `.d.ts`）+ 零依赖构建脚本** | `package.json` 已声明 `"type": "module"`：Node ESM 零转译直接 `import` `.js`，`tsc 5.9` 原生自动绑定同名 `.d.ts`（规避 `.mjs`/`.d.ts` 不配对） |
| **4. 视觉气质** | **精工曜蓝 Pro（Linear / macOS 原生质感进化）+ 强类型 Accent 槽位** | 离线 OKLCH 校准输出精确 sRGB Hex；5 层光学表面 + 1 种毛玻璃材质 + 4 档抬升；预留 `AccentPreset` 扩展槽 |
| **5. 密度与空间** | **三档「字号 + 密度联动」（桌面专属）+ 4px 间距阶梯 + 同心圆角** | 沿用现有 3 档开关，联动字号/行高/控件高/内边距；移动端触控热区独立锁定 `≥ 44px` |
| **6. 交互与层级** | **五态矩阵 + 工程状态文法 + 双模式焦点环 + 9 级 Z-index（与 AntD 绑定）** | 保持 90/120/180ms 克制动效基线，重点强化状态边界、冻结列景深与无死角键盘导航 |
| **7. 命名与门禁** | **保留简洁语义命名 + 移动端双暗色契约 + `npm run check` 三道前置门禁** | 迁移平滑、代码高可读；产物漂移 + 全表面 WCAG 矩阵 + 硬编码棘轮基线全部自动化把关 |

## 2. 现状诊断（v4.2 审计基线）

对当前仓库真实源码扫描暴露 4 类结构性痛点：

1. **5 处独立 Token 源手工同步且已漂移**
   - `docs/design-v4-obsidian-blue/tokens.css` & `tailwind.tokens.js` 停留在 v4.1，`src/index.css` 已演进出 `--surface-sidebar`、`--surface-hover`、`--surface-active`、`--shell-gutter`、`--duration-*`、`--z-*` 等 v4.2 变量。
   - `src/theme/themeConfig.ts` 手工镜像 `LIGHT`/`DARK` 对象，依赖 `src/theme/__tests__/themeConfig.test.ts` 用正则解析 `src/index.css` 防跑偏。
   - `src/mobile/mobile.css` 独立维护 `--m-*` 变量，色值与桌面端割裂（亮色主色 `#2f54eb` vs `#2F44D8`、底色 `#f4f6fa` vs `#F7F8FA`、成功绿 `#16a34a` vs `#0C9A68`），且暗色选择器机制不同（移动端用 `data-theme='dark'` + `prefers-color-scheme: dark`，桌面端用 `.dark`）。
   - `src/components/DynamicsSelection/charts/chartTheme.ts` 与 `src/components/VehicleDesigner/Canvas/cadTheme.ts` 各自手写静态 Hex，画布底色（`#FAFBFD` / `#0E131B`）与工作台底色（`#F7F8FA` / `#0E1116`）存在肉眼色差。
2. **基础原语与组件层偏薄**
   - 仅有 `--shell-gutter`/`--panel-gap` 和 3 档圆角（`4/6/8px`），缺少 4px 间距阶梯与同心圆角规则（`Modal` 写死 `10px`，移动端混用 `9/10/11/13/16px`）。
   - 桌面端仅有 `--shadow-popover`，缺少分层抬升与冻结列/吸顶阴影。
3. **字号与密度割裂 + 局部硬编码回潮**
   - `src/App.tsx`（第 116–118、165 行）与 `src/store/settingsStore.ts` 已驱动 `data-font-scale` 与 `FONT_SCALE_PX`，但 `src/index.css` 写死 `--table-head-h: 36px` / `--table-row-h: 40px` / `.cell-edit-text { min-height: 24px }`，`themeConfig.ts` 写死 `Button.controlHeight: 32`、`TABLE_DENSITY`、`Tabs.titleFontSize: 14`、`Segmented` 色值。
   - 业务组件存在硬编码 `fontSize: 18` / `11`（如 `EnumImportModal.tsx`、`TagSelector.tsx`、`ParamRow.tsx`）以及 `.compare-diff-row` 中的裸写 `rgba(...)`。
4. **业务交互态与层级契约不完整**
   - 缺少 `selected`、`selected-hover`、`editing`、`dirty`、`diff-subtle` 语义 Token；Z-index 未与 AntD v6 `zIndexPopupBase` 对齐。

## 3. 三层 Token 架构与 SSOT 工程设计

### 3.1 零依赖 ESM 目录结构与构建机制

基于 `package.json` 的 `"type": "module"` 与 `typescript: ~5.9.3`，Token 数据源采用 **纯 ESM `.js` + 同名 `.d.ts` 类型声明**（原生 Node 零依赖直接 `import`，`.js` 模块间相对导入强制携带 `.js` 后缀；`tsc` 原生自动匹配 `.d.ts`，并在 `eslint.config.js` 为 `src/design-tokens/*.js` 配置独立 Node/ESM 规则块，避免误触发浏览器/TS 项目规则）：

```text
src/design-tokens/
├── primitives.js / .d.ts     # Layer 1: OKLCH 离线校准后的静态 Hex 色阶 + 字体栈 + 4px 间距 + 圆角 + 动效 + 9 级 z-index
├── accents.js / .d.ts        # AccentPreset 强类型槽位（一期精磨 obsidian-blue，预留扩展）
├── semantic.js / .d.ts       # Layer 2: Light / Dark 双套语义映射（表面、文字、边框、状态、抬升、材质、业务信号）
├── scales.js / .d.ts         # 桌面三档「字号 + 密度联动」契约（small / medium / large，同时导出虚拟滚动 rowHeight 常量）
├── domains.js / .d.ts        # Layer 3: 5 端领域映射（AntD / Tailwind / Mobile 别名 / Chart & Offline HTML / CAD & 3D UI）
├── contrast.js / .d.ts       # WCAG 2.1 相对亮度、Alpha 合成与对比度纯函数
├── index.ts                  # TS 统一入口（re-export 全量数据与类型，供 Vite / Vitest / 业务组件直接 import）
└── __tests__/
    └── tokens.test.ts        # WCAG 全表面矩阵 + 行高数学不变量 + 明暗成对完整性 + FOUC 一致性 + 产物漂移校验

scripts/
├── build-tokens.mjs          # 零依赖生成脚本（直接 import src/design-tokens/*.js），支持 --check 漂移校验
├── check-token-hygiene.mjs   # 硬编码色值 / fontSize 棘轮基线门禁（存量白名单，新增拦截）
└── token-hygiene-baseline.json

src/styles/                   # 【以下全部自动生成，禁止手改；eslint globalIgnores 豁免生成产物】
├── tokens.generated.css              # 桌面 + 移动共用底座（:root、.dark/:root[data-theme='dark']、空格分隔 RGB 通道、桌面三档密度、prefers-reduced-motion 兜底及 --fs-aux 兼容）
├── tokens.mobile-media.generated.css # 移动端专属系统暗色兜底（@media (prefers-color-scheme: dark) { :root:not([data-theme='light']) }，镜像全量暗色变量及 --*-rgb 通道）
└── tailwind.tokens.generated.mjs     # 供 tailwind.config.js 直接 ESM import（含 rgb(var(--*-rgb) / <alpha-value>) 与 v4 兼容键）

docs/design-v5/
└── tokens.json               # 【自动生成】W3C DTCG 标准快照
```

### 3.2 五端消费管线与兼容性契约

| 消费端 | 接入方式 | 关键兼容性与防坑契约 |
|---|---|---|
| **① Desktop CSS & Tailwind v3** (`src/index.css`, `tailwind.config.js`) | `src/index.css` **第 1 行**（`@tailwind base;` 之前）`@import './styles/tokens.generated.css';`；`tailwind.config.js` `import` `tailwind.tokens.generated.mjs` | ① `darkMode: ['selector', ':is(.dark, [data-theme="dark"])']`；② 语义色（`brand`/`success`/`warning`/`danger`/`info`/`surface`/`line`）使用**空格分隔** `--*-rgb`（如 `43 66 214`）配 `rgb(var(--brand-rgb) / <alpha-value>)` 支持 `/opacity`；③ Phase 1 **100% 兼容保留**现有 `surface`/`line`/`asset`/`graphite`/`brand` 键名 |
| **② Ant Design v6** (`src/theme/themeConfig.ts`) | 调用 `domains.js` 派生函数，删除手写 `LIGHT`/`DARK` 及 `Segmented`/圆角/字号硬编码 | ① 保留向后兼容签名 `getThemeConfig(isDark: boolean, fontSizeOrScale: number \| FontScale = 13, accentPreset: AccentId = 'obsidian-blue')`（非法或越界 `fontSizeOrScale` 统一兜底至 `'medium'`，兼容 `App.tsx` 与 `motionSystem.test.ts` 并与 `accents.js` 闭环）；② Phase 1 沿用 JS Token 对象 + 主题切换时临时禁用过渡防撕裂；③ 按 §6.3 锚定 `zIndexPopupBase: 1000` 并显式覆写 Toast 层级 |
| **③ Mobile Viewer** (`src/mobile/mobile.css`) | 顶部依次 `@import '../styles/tokens.generated.css';` 与 `@import '../styles/tokens.mobile-media.generated.css';` | ① `vite.mobile.config.ts`（`root: src/mobile`）独立零 Tailwind/AntD 构建，支持相对路径 CSS import；② 暗色同时响应 `[data-theme='dark']` 与系统暗色媒体查询（镜像完整 `--*-rgb` 通道），绝不向桌面端泄漏媒体查询；③ `--m-*` 改为语义别名，触控热区独立锁定 `≥ 44px` |
| **④ Dynamics Chart & 离线 HTML 报告** (`chartTheme.ts` 及 HTML 导出器) | 直接 `import` `domains.js` 导出的纯静态 sRGB Hex 对象（零 `var(--*)`） | 离线 HTML 报告生成器直接消费 `STATIC_LIGHT_CHART_PALETTE` 等静态 Hex 常量拼装内联 `<style>`/`<svg>`，确保脱离运行环境后零 `var(--` 残留 |
| **⑤ CAD & 3D 视口 UI** (`cadTheme.ts` 及 Three.js 场景辅助色) | 直接 `import` `domains.js` 导出的静态 sRGB Hex 对象 | Three.js 视口 UI 辅助色（背景/网格/标注/高亮）统一纳入 `domains.js`；物理材质色（车漆/金属/橡胶）集中在 `Scene3D/materials/` 并在门禁 3 显式豁免 |

### 3.3 首屏防闪烁（FOUC）与运行时清理契约

- 在桌面 `index.html` 与移动端 `src/mobile/index.html` 的 `<head>` 最前插入 `< 400 bytes` 同步内联脚本，读取与 `src/App.tsx` 一致的 `localStorage` key（`theme-storage` / `settings-storage`），在首帧渲染前同步写入 `html.dark`、`data-font-scale`（桌面）或 `data-theme`（移动）。
- 桌面脚本按首屏主题写入对应静态 Hex 至 `document.documentElement.style.backgroundColor`（`#F6F7FA` / `#0D1017`）以消除 Tauri 冷启动白闪；**React 挂载完成后以及每次主题切换时必须立即调用 `document.documentElement.style.removeProperty('background-color')`**，将根背景控制权交还给 `html { background: var(--surface-1); }`，避免锁死根背景色。
- `tokens.test.ts` 自动断言 `index.html` 内联脚本中的亮/暗背景 Hex 与 `semantic.js` 的 `--surface-1` 一致，防止漂移。

## 4. 视觉与色彩规范（v5 · 精工曜蓝 Pro）

### 4.1 色彩纪律、OKLCH 校色与 Accent 槽位契约

- **用色纪律**：色彩是信号，不是填充。语义色仅用于文字、图标、边线与状态点；大面积行底色仅允许用于版本对比差异行（`--diff-*-bg`）。
- **OKLCH 校色机制**：`primitives.js` 存储**离线 OKLCH 感知均匀校准后的精确 sRGB Hex**（附 OKLCH 元数据注释，零运行时色域转换，确保 5 端像素级一致）。
- **强类型 `AccentPreset` 槽位（`accents.js`）**：一期仅启用 `obsidian-blue`，每个注册预设必须提供完整明暗字段并通过 `tokens.test.ts` 全量 WCAG 断言：
  `{ brand, brandStrong, brandFill, brandFillHover, brandOnFill, brandWeak, brandBorder, brandRing, brandGlow, selectedBg, selectedHoverBg, rgb }`（`brandOnFill` 保证未来扩展高明度强调色时自动切换深色文字，不击穿 4.5:1；未来开放多强调色切换时，CSS 侧通过 `[data-accent='<id>']` 覆写块与 AntD `accentPreset` 同步切换）。

### 4.2 五层光学表面 + 一种毛玻璃材质 + 四档抬升

| 类别 / 层级 | CSS Token | 亮色值 | 暗色值 | 职责与视觉语义 |
|---|---|---|---|---|
| **L0 沉底画布** | `--surface-1`（别名 `--surface-canvas`） | `#F6F7FA` | `#0D1017` | 应用主背景、工作区衬底 |
| **L1 侧栏中性层** | `--surface-sidebar` | `#F0F2F7` | `#10141D` | 左侧导航栏（略冷微沉，拉开桌面纵深） |
| **L2 主容器/卡片** | `--surface-2`（别名 `--surface-card`） | `#FFFFFF` | `#141923` | 表格容器、主卡片、信息面板 |
| **L3 嵌入/表头层** | `--surface-3`（别名 `--surface-inset`） | `#EEF1F6` | `#1D2432` | 表头、搜索框底、分段器底槽、代码块浅底 |
| **L4 抬升浮层** | `--surface-elevated` | `#FFFFFF` | `#1E2636` | Popover、Dropdown、Modal、Context Menu、Command Palette |
| **半透明材质（非实体层）** | `--surface-glass` | `rgba(255, 255, 255, 0.84)` | `rgba(20, 25, 35, 0.84)` | 吸顶工具栏、移动端顶底栏、悬浮 Dock（配合 `backdrop-filter: blur(16px) saturate(180%)`） |

**四档抬升（Elevation）与微高光精确 CSS 值**：

| Token | 亮色 CSS 值 | 暗色 CSS 值 | 适用元素 |
|---|---|---|---|
| `--elevation-0` | `none` | `none` | 平铺面板、表内元素 |
| `--elevation-1` | `0 1px 2px rgba(16, 20, 30, 0.05), 0 0 0 1px rgba(16, 20, 30, 0.03)` | `none`（靠 L0→L2 亮度差 + `1px` `--border-default`） | 卡片、移动端列表行、浮件 |
| `--elevation-2` | `0 4px 16px rgba(16, 20, 30, 0.10), 0 1px 3px rgba(16, 20, 30, 0.06)` | `0 8px 24px rgba(0, 0, 0, 0.48)`（叠加 `--border-popover` + `--elevation-top-highlight`） | Popover、Dropdown、Tooltip、右键菜单 |
| `--elevation-3` | `0 12px 32px rgba(16, 20, 30, 0.14), 0 2px 6px rgba(16, 20, 30, 0.06)` | `0 16px 40px rgba(0, 0, 0, 0.62)`（叠加 `--border-popover` + `--elevation-top-highlight`） | Modal、⌘K 命令面板、移动端悬浮 Dock |
| `--elevation-top-highlight` | `inset 0 1px 0 rgba(255, 255, 255, 0.72)` | `inset 0 1px 0 rgba(255, 255, 255, 0.06)` | 顶栏胶囊、键帽、暗色浮层光学顶缘 |

### 4.3 明暗双套核心语义色表（全表面 WCAG 2.1 数学实测）

门禁 2 校验矩阵规定：
- **文字与品牌文字类**：覆盖 `{L0, L1, L2, L3, L4, surface-active, surface-selected, surface-selected-hover, diff-subtle-hover}` 全部适用背景（主文字/品牌文字 L2 达 AAA `≥ 7.0:1`，全表面最劣值 `≥ 4.5:1`）。
- **图形与控件描边类**：覆盖 `{L0, L2, L3, L4}` 全表面 `≥ 3.0:1`。
- **实色填充按钮**：`--brand-on-fill`（`#FFFFFF`）在 `--brand-fill` 与 `--brand-fill-hover` 上均 `≥ 4.5:1`。

| Token | 亮色值 | 亮色 L2 / 最劣对比度 | 暗色值 | 暗色 L2 / 最劣对比度 | 门禁底线 |
|---|---|---:|---|---:|---|
| `--text-1` | `#161922` | **17.55 / 14.23** | `#EAEDF4` | **15.02 / 10.42** | L2 ≥ 7.0，全表面 ≥ 7.0 |
| `--text-2` | `#434B5C` | **8.75 / 7.09** | `#B0B9CA` | **8.92 / 6.19** | L2 ≥ 7.0，全表面 ≥ 4.5 |
| `--text-3` | `#5B6476` | **5.95 / 4.82** | `#949FB3` | **6.60 / 4.58** | 全表面 AA ≥ 4.5 |
| `--text-4` | `#A8B0BF` | 2.18（豁免） | `#5C6577` | 3.00（豁免） | 禁用态 / 占位符 |
| `--brand` | `#2B42D6` | **7.36 / 5.97** | `#94A8FA` | **7.75 / 5.37** | L2 ≥ 7.0，全表面 ≥ 4.5 |
| `--brand-fill` | `#2B42D6` | **7.36**（白字） | `#4B63E8` | **4.94**（白字） | 白字 AA ≥ 4.5 |
| `--brand-fill-hover` | `#2235B5` | **9.36**（白字） | `#5367EA` | **4.67**（白字） | 白字 AA ≥ 4.5 |
| `--brand-ring` | `#5C72EC` | **4.14 / 3.66** | `#A2B3FA` | **8.69 / 7.48** | 全表面 ≥ 3.0 |
| `--border-default` | `#E3E7EF` | 装饰分隔 | `#273040` | 装饰分隔 | 装饰分隔线 |
| `--border-strong` | `#C7CEDB` | 装饰强调 | `#384357` | 装饰强调 | 分组强调分隔线 |
| `--border-control` | `#7B8598` | **3.72 / 3.28**（L3） | `#667490` | **3.74 / 3.22**（L4） | L0/L2/L3/L4 全表面 ≥ 3.0 |
| `--border-hover` | `#636D82` | **5.24** | `#7E8DA9` | **5.30** | 控件悬停提亮 |
| `--border-popover` | `#DCE1EB` | 浮层描边 | `#323D52` | 浮层描边 | Popover/Modal/Menu 轮廓 |
| `--success-text` | `#086E49` | **6.29 / 5.10** | `#5BD4A5` | **9.56 / 6.63** | 全表面 AA ≥ 4.5 |
| `--warning-text` | `#8F4F04` | **6.39 / 5.18** | `#F6BE65` | **10.45 / 7.25** | 全表面 AA ≥ 4.5 |
| `--danger-text` | `#BE2428` | **6.05 / 4.90** | `#F68A8E` | **7.50 / 5.20** | 全表面 AA ≥ 4.5 |
| `--info-text` | `#0A6E7E` | **5.92 / 4.80** | `#64C2CF` | **8.52 / 5.91** | 全表面 AA ≥ 4.5 |
| `--success` | `#0A8F60` | **4.11 / 3.63** | `#3BC08C` | **7.63 / 6.57** | 图形层全表面 ≥ 3.0 |
| `--warning` | `#C27004` | **3.74 / 3.30** | `#F0A83C` | **8.69 / 7.48** | 图形层全表面 ≥ 3.0 |
| `--danger` | `#DA3D42` | **4.44 / 3.92** | `#F06A6E` | **5.86 / 5.05** | 图形层全表面 ≥ 3.0 |
| `--info` | `#0C7686` | **5.31 / 4.69** | `#3FA8B8` | **6.29 / 5.42** | 图形层全表面 ≥ 3.0 |

### 4.4 存量与领域 Token 迁移契约

| 领域类别 | 包含 Token | v5 处置策略 |
|---|---|---|
| **语义弱底色（Tag/Badge）** | `--brand-weak`、`--success-weak`、`--warning-weak`、`--danger-weak`、`--info-weak`、`--brand-border`、`--brand-glow` | 保留命名，基于 v5 图形层 RGB 按 `0.09–0.14` 统一派生 |
| **版本对比 Diff 四态** | `--diff-{added,removed,modified}-{bg,chip-bg,bar,text}`（`unchanged` 无着色） | 沿用 v4.2 结构，`bar`/`text` 对齐 §4.3 新语义色，`bg`/`chip-bg` 保持明色 50 阶、暗色 12%/22% Alpha |
| **必填缺失 / 置信度 / 数据源** | `--req-missing-{bg,border,text}`、`--conf-{high,mid,low}`、`--src-{announcement,asset,excel}-{bg,text}`、`--asset-active-{bar,dot}` | 保留命名；`--conf-*` 与 `--req-missing-*` 映射至 §4.3 语义图形/文字色；`--src-*` 保持独立中性偏色 |
| **基础设施件** | `--mask`、`--scrollbar-{thumb,hover}`、`--selection-bg`、`--code-{inline-bg,inline-text,bg,text,comment,keyword,string}`、`--toast-{bg,text}`、`--swatch-border`、`--table-{header-bg,row-hover,stripe}` | 全部迁入 `semantic.js`，对齐 v5 表面与文字色阶 |
| **字体栈与等宽数字** | `--font-sans`（系统中文栈）、`--font-mono`（等宽栈）、`--lh-tight: 1.25`、`--lh-normal: 1.5`、`--lh-loose: 1.75`、`tabular-nums` | 迁入 `primitives.js`，同时供 CSS 与 AntD `FONT_SANS` 单源引用 |
| **Chart & 离线 HTML（`chartTheme.ts`）** | 6 色序列 `--chart-1..6` + 动力/制动/能耗专用色 + `bg`/`plotBg`/`grid`/`axis`/`textPrimary`/`textMuted` | `bg`/`plotBg`/`grid`/`text*` 对齐 v5 L0/L2/边框/文字色；`seriesLight/Dark` 对齐 v5 语义 6 色；导出纯静态 Hex 对象零 `var(--*)` |
| **CAD & 3D UI（`cadTheme.ts`）** | `bg`/`gridMinor`/`gridMajor`/`dim*`/`cargo*`/`battery*`/`blind*`/`slotColors` | 迁入 `domains.js` 派生静态 Hex，`bg` 对齐 `--surface-1`，品牌与告警标注色对齐 v5 |
| **Mobile 别名映射（`mobile.css`）** | `--m-bg` → `var(--surface-1)`、`--m-surface` → `var(--surface-2)`、`--m-surface-inset` → `var(--surface-3)`、`--m-surface-elevated` → `var(--surface-elevated)`、`--m-surface-glass` → `var(--surface-glass)`、`--m-border` → `var(--border-default)`、`--m-border-strong` → `var(--border-strong)`、`--m-text-1..4` → `var(--text-1..4)`、`--m-brand` → `var(--brand-fill)`、`--m-brand-hover` → `var(--brand-fill-hover)`、`--m-brand-weak` → `var(--brand-weak)`、`--m-brand-border` → `var(--brand-border)`、`--m-success/warning/danger` → `var(--success/warning/danger-text)`、`--m-diff-bg` → `var(--diff-modified-bg)`、`--m-toast-{bg,text}` → `var(--toast-{bg,text})`、`--m-sticky-shadow` → `var(--shadow-sticky-x)`、`--m-card-shadow` → `var(--elevation-1)`、`--m-float-shadow` → `var(--elevation-3)` | 移动端色值与投影 100% 收敛至底座；移动端独有布局变量（`--m-tabbar-h: 60px`、`--m-touch-target: 44px`、`--m-star`）保留在 `mobile.css` |

## 5. 空间阶梯、同心圆角与「字号 + 密度联动」体系

### 5.1 4px 基准空间阶梯（Spacing）

`--space-1: 4px`、`--space-2: 8px`、`--space-3: 12px`（`= --shell-gutter = --panel-gap`）、`--space-4: 16px`、`--space-5: 20px`、`--space-6: 24px`、`--space-7: 28px`、`--space-8: 32px`（连续 8 档）。

### 5.2 同心圆角规则（Concentric Radius）

- **几何公式**：`r_inner = max(r_outer - padding, 2px)`。
- **7 档标量**：`--radius-xs: 3px`、`--radius-sm: 4px`、`--radius-md: 6px`、`--radius-lg: 8px`、`--radius-xl: 12px`、`--radius-2xl: 16px`、`--radius-pill: 9999px`。
- **典型配对**：Modal / ⌘K / 移动端卡片（`12px` + `6px` 边距 → 内嵌按钮 `6px`）；列表外壳 / 右键菜单（`8px` + `4px` 边距 → 内嵌项 `4px`）；AntD `Modal.borderRadiusLG` 统一至 `12px`，移动端圆角收敛至 `8px / 12px`。

### 5.3 桌面三档「字号 + 密度联动」数学闭合契约（`data-font-scale`）

- **作用域声明**：`--density-*` 与 `data-font-scale` **仅作用于桌面端**；移动端触控热区独立锁定 `--m-touch-target: 44px`（紧凑图标按钮 `≥ 36px`）。
- **表格行高闭合机制**：`td`/`th` 显式声明 `height: var(--density-row-h / head-h); box-sizing: border-box;`；不变量 **`controlSmH + 2 * cellPy + 1 <= rowH`**（`cellPy` 为表格密度专用标量，独立于 4px 布局间距标尺，由 `scales.js` 统一管理）。纯文本单元格（`.cell-edit-text`/`.cell-plain`）设 `min-height: var(--density-control-sm-h); line-height: var(--lh-normal);` 并默认单行省略 + Tooltip。
- **虚拟滚动与 `size="small"` 边界**：虚拟滚动表格统一使用当前档位标准行高（直读 `scales.js` 导出的数字常量 `rowHeight`），**禁止**在虚拟滚动表上叠加 `size="small"`；非虚拟滚动的弹窗/嵌套子表允许使用 `size="small"`（上下内边距收紧 `2px`）。
- **Windows 低 DPI 底线**：`small` 档中文可读底线锁定 `11px`（`--fs-micro: 10px` 仅限 ASCII/数字徽标）。

| 维度 Token | 紧凑 `small` | 标准 `medium`（默认） | 舒展 `large` | 数学验算 / 说明 |
|---|---:|---:|---:|---|
| `--fs-micro`（仅 ASCII/数字） | `10px` | `10px` | `11px` | 禁止用于中文正文 |
| `--fs-caption` / `--fs-aux` | `11px` / `11px` | `11px` / `12px` | `12px` / `14px` | 中文底线 `≥ 11px` |
| `--fs-body` / `--fs-title` | `12px` / `13px` | `13px` / `14px` | `15px` / `16px` | 同步驱动 `Tabs.titleFontSize` |
| `--fs-section` / `--fs-page` | `15px` / `18px` | `16px` / `20px` | `18px` / `23px` | 区块与页面标题 |
| `--fs-stat` / `--fs-hero` | `24px` / `30px` | `26px` / `32px` | `30px` / `36px` | KPI 数值与大屏展示 |
| `--density-head-h`（`headPy`） | `32px`（`5px`） | `36px`（`7px`） | `40px`（`8px`） | `th` 固定高度 |
| `--density-row-h` | `36px` | `40px` | `44px` | 同步导出 `scales.js` `rowHeight` |
| `--density-control-h` | `28px` | `32px` | `36px` | AntD 默认按钮/输入框高度 |
| `--density-control-sm-h` | `22px` | `24px` | `28px` | 同步驱动 `.cell-edit-text` `min-height` |
| `--density-cell-py` / `px` | `6px` / `8px` | `7px` / `8px` | `7px` / `10px` | `22+12+1=35≤36`、`24+14+1=39≤40`、`28+14+1=43≤44` |
| `--density-card-pad` | `12px` | `16px` | `20px` | 同步驱动 AntD `Card.paddingLG` |

## 6. 交互态矩阵、工程状态文法与层级/动效精修

### 6.1 五态交互矩阵与双模式焦点环

| 状态 Token | 亮色 | 暗色 | 语义与使用约束 |
|---|---|---|---|
| `--surface-hover` | `#ECF0F6` | `#1C2332` | 列表行、导航项、只读单元格悬停 |
| `--surface-active` | `#E3E8F2` | `#242D40` | 按下态 / 轻激活底 |
| `--surface-selected` | `rgba(43, 66, 214, 0.08)` | `rgba(148, 168, 250, 0.14)` | 表格勾选行、当前激活资产、选中导航 |
| `--surface-selected-hover` | `rgba(43, 66, 214, 0.13)` | `rgba(148, 168, 250, 0.20)` | 选中项上的二次悬停 |
| `--focus-ring-outline` | `2px solid var(--brand-ring)`（配 `outline-offset: 2px`） | 同左 | 常规控件焦点环（透明缝隙自适应任意背景） |
| `--focus-ring-inset` | `inset 0 0 0 2px var(--brand-ring)` | 同左 | `overflow: hidden` 容器内部（表格单元格、内联输入框）防裁切内向环 |

### 6.2 工程业务状态文法（Domain Signals）

- **内联编辑态**：`--state-editing-bg: var(--surface-2)`、`--state-editing-border: var(--brand)`、`--state-editing-ring: 0 0 0 2px var(--brand-weak)`。
- **未保存脏值（Dirty）**：`--state-dirty-bar: var(--brand)`（左缘 2px 细条）、`--state-dirty-dot: var(--warning)`。
- **版本对比混合视图弱差异行**：`--diff-subtle-bg`（亮 `rgba(194, 112, 4, 0.055)` / 暗 `rgba(240, 168, 60, 0.08)`）、`--diff-subtle-hover`（亮 `rgba(194, 112, 4, 0.095)` / 暗 `rgba(240, 168, 60, 0.13)`）。
- **冻结列与吸顶边缘投影**：`--shadow-sticky-x`（亮 `6px 0 12px -6px rgba(16, 20, 30, 0.10)` / 暗 `6px 0 14px -4px rgba(0, 0, 0, 0.45)`）、`--shadow-sticky-y`（亮 `0 4px 10px -4px rgba(16, 20, 30, 0.08)` / 暗 `0 4px 12px -4px rgba(0, 0, 0, 0.42)`）。

### 6.3 9 级 Z-index 阶梯（与 AntD v6 同向协作）与动效基线

- **9 级 Z-index**：`--z-sticky: 20` → `--z-sidebar: 40` → `--z-topbar: 50` → `--z-dock: 80` → `--z-drawer: 1000` → `--z-modal: 1020` → `--z-popover: 1050` → `--z-context-menu: 1200` → `--z-toast: 1300`。
- **AntD v6 `useZIndex` 协作约定**：在 `domains.js` 中将 AntD `token.zIndexPopupBase` 锚定在 **`1000`**（对齐 `--z-drawer`），让 AntD 原生相对递增自然处理 Drawer/Modal 互嵌及内部 Select/Popover/Tooltip（落于 `1000–1120` 区间，绝不覆写对抗原生递增）；同时显式绑定自定义右键菜单 `--z-context-menu: 1200` 与 AntD `Message.zIndexPopup / Notification.zIndexPopup: 1300`（对齐 `--z-toast: 1300`），确保 Toast 永不被弹层或右键菜单遮挡。
- **动效基线**：时长 `--duration-micro: 90ms`、`--duration-fast: 120ms`、`--duration-base: 180ms`、`--duration-exit: 130ms`、`--duration-emphasis: 1200ms`；曲线 `--ease-ui: cubic-bezier(0.23, 1, 0.32, 1)`、`--ease-exit: cubic-bezier(0.4, 0, 1, 1)`、`--ease-spring: cubic-bezier(0.34, 1.38, 0.64, 1)`；表格行 hover 瞬时无渐变；`tokens.generated.css` 输出 `@media (prefers-reduced-motion: reduce)` 兜底规则，将非必要过渡时长收敛至 `0ms`。

## 7. 三道自动防回退门禁（接入 `package.json` `check`）

`package.json` 新增 `tokens:build`、`tokens:check`、`tokens:hygiene`，`check` 升级为：
`"check": "npm run tokens:check && npm run tokens:hygiene && npm run lint && npm run typecheck && npm run test && npm run build"`（门禁 1 对应 `tokens:check`，门禁 2 随 `npm run test` 自动执行，门禁 3 对应 `tokens:hygiene`）。

1. **门禁 1 — 产物漂移校验（`node scripts/build-tokens.mjs --check`）**：内存重新生成 4 份产物并与磁盘逐字节比对。
2. **门禁 2 — 全表面 WCAG 矩阵与契约断言（`src/design-tokens/__tests__/tokens.test.ts`，位于 `src/**/__tests__/*.test.ts` 随 `npm run test` 执行）**：① Light/Dark 语义键成对完整性；② 全表面矩阵 WCAG 2.1 数学断言（含所有注册的 `AccentPreset`）；③ 三档密度不变量 `controlSmH + 2 * cellPy + 1 <= rowH`；④ `index.html` FOUC 内联背景 Hex 与 `--surface-1` 一致性；⑤ 直接调用离线 HTML 报告导出函数断言输出字符串零 `var(--`（不依赖 `dist/` 产物）。
3. **门禁 3 — 硬编码卫生棘轮基线（`node scripts/check-token-hygiene.mjs`）**：
   - 扫描范围：`src/**/*.{ts,tsx,css}`；
   - 显式豁免：`src/design-tokens/**`、`src/styles/*.generated.*`、`**/*.test.*`、`src/components/VehicleDesigner/Scene3D/**`（Three.js 物理材质与灯光色，UI 辅助色抽离至 `cadTheme.ts`）；
   - 检测规则：裸写 `#RGB/#RRGGBB`、`rgb(/rgba(` 及内联 `fontSize:\s*\d+`；
   - 棘轮约束：Phase 1 生成初始存量基线 `scripts/token-hygiene-baseline.json`（不阻断存量），只拦截新增或单文件违规数上升，随 Phase 2 清理单调递减。

## 8. 两阶段实施路线图与可量化验收标准

### Phase 1：SSOT 底座与色值一次同源切换（零布局/密度破坏）

- **核心任务**：
  1. 新建 `src/design-tokens/`（`.js` + `.d.ts` + `index.ts`）与 `scripts/build-tokens.mjs`、`scripts/check-token-hygiene.mjs`；更新 `eslint.config.js`（`globalIgnores` 排除 `src/styles/*.generated.*`，为 `src/design-tokens/*.js` 配置独立 ESM 规则块）。
  2. 生成 4 份产物并接入 5 端消费（`src/index.css` 第 1 行 `@import`、`tailwind.config.js`、`src/theme/themeConfig.ts`、`src/mobile/mobile.css`、`chartTheme.ts` & `cadTheme.ts`），同时确认 `vite.mobile.config.ts` 开发模式下允许访问 `../styles/*.generated.css`。
  3. 桌面 `index.html` 与移动 `src/mobile/index.html` 加入 `<head>` 防 FOUC 脚本，并在挂载/切换主题时清理内联 `background-color`。
  4. 确认 `tokens.generated.css` 保留 `--fs-aux` 兼容变量，迁移 `themeConfig.test.ts` 的 `readIndexCss()` 至 `tokens.generated.css`，新增 `tokens.test.ts`，接入 `package.json` `check` 并生成初始 `token-hygiene-baseline.json`。
- **可量化验收标准**：
  - `npm run check` 全绿；
  - `tokens.test.ts` 离线 HTML 报告函数输出字符串 `var(--` 命中数为 `0`；
  - 默认 `medium` 档表格行高维持 `40px`、主按钮高度维持 `32px`（零布局回归）。

### Phase 2：UI/UX 体验焕新（可见体感升级）

- **核心任务**：
  1. 打通桌面三档「字号 + 密度联动」（`Settings` 文案升级为「紧凑 / 标准 / 舒展」，联动 `themeConfig.ts`、`index.css`、`scales.js` 虚拟滚动行高与 `themeConfig.test.ts` 断言）。
  2. 落地光学抬升与毛玻璃材质（`--elevation-1..3`、`--elevation-top-highlight`、`--surface-glass`、`--shadow-sticky-x/y`）。
  3. 落地工程状态文法（`--surface-selected*`、`--state-editing-*`、`--state-dirty-*`）与双模式焦点环。
  4. 同心圆角收敛（Modal `12px`、移动端 `8/12px`）与核心模块硬编码清零；归档 `docs/design-v4-obsidian-blue/`。
- **可量化验收标准**：
  - `token-hygiene-baseline.json` 中 `src/components/` 与 `src/mobile/` 的硬编码条目数较 Phase 1 基线**下降 ≥ 85%**，且 5 个核心模块（`SmartFiller`、`ParameterWorkbench`、`RegulationLibrary`、`VehicleDesigner`、`mobile`）违规数归 `0`；
  - 6 组合视觉走查（亮/暗 × 紧凑/标准/舒展，默认 `obsidian-blue` Accent）覆盖 5 个必测核心视图：**资产池列表、多车参数对比表、车型设计器、动力制动选型图谱、手机查看器**，确认无文字裁切、无表头错位、暗色浮层与控件边界清晰、移动端触控热区 `≥ 44px`；
  - 主题/密度切换性能：在 ≥ 200 行参数对比表视图中，用 `performance.now()` 测量从触发切换至双 `requestAnimationFrame`（`rAF(() => rAF(...))`）完成耗时 `< 100ms`（覆盖样式重算与首帧提交）；`npm run check` 全绿。
