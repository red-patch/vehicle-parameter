# 全仓统一 Apple 级动效语言升级 — 设计与实施记录

> 日期：2026-11-26 ｜ 状态：**已实施**
> 定调：克制、连贯、可打断、零性能税 —— 动效只用于解释「发生了什么（从哪来、到哪去、和什么有关）」，绝不做无意义装饰。
> 前置文档：`docs/design-baseline/README.md`、`docs/plans/2026-11-22-桌面工作台UI与交互语法升级-design.md`

---

## 1. 按「状态变化」全仓审计发现

按照 **出现 / 消失 / 移动 / 变大小 / 换内容 / 换图标 / 数值跳动 / 按下 / 悬停 / 加载 / 完成 / 出错** 十二类状态迁移逐一排查：

1. **规则互相打架，缺少单一节奏源**：`index.html` 曾用 `--ag-transition-duration: 100ms !important` 强行覆写全应用按钮与 hover，与 `src/index.css` 内的 `0.15s / 0.2s ease` 以及 AntD v6 默认 `0.2s–0.3s` 曲线互相冲突，导致按压、弹窗、下拉菜单节奏割裂。
2. **展开/收起与浮层缺空间因果**：
   - `CollapsibleContextBar` 整块重挂载闪烁，箭头在 `UpOutlined`/`DownOutlined` 间硬切；
   - 资产池左侧导航浮窗直接挂载/卸载瞬跳，关闭后不可打断；
   - 浮动购物车浮层缺少从右下角胶囊长出的空间原点；
   - `AssetGroupHeader` / `AssetSidebar` / `CompareFileSummary` 折叠态与展开态之间缺乏指示箭头旋转与轻柔落位。
3. **微交互确认与反馈偏硬**：
   - 卡片 `+`→`✓` 激活、导出完成 `✓`、`FacetChips` 选中、暗亮模式日月图标切换无轻弹确认；
   - 工作集数量变更（顶栏 `工作集 N` 与右下角 `N 台车`）缺少余光跳动提示；
   - 手机中继实时连接中（`connecting`）的圆点缺乏呼吸信号；
   - 整车设计参数跨越约束阈值（正常 / 警告 / 危险）时边框与底色瞬变，拖拽滑杆保持 0ms 直跟手不变。
4. **移动端与桌面端节奏未对齐**：`src/mobile/mobile.css` 散落 `120ms/150ms/160ms/200ms ease`，未与桌面端 `--ease-ui` 对齐。

---

## 2. 统一动效词表（单一事实源）

| Token | 取值 | 职责边界 |
|---|---|---|
| `--ease-ui` | `cubic-bezier(0.23, 1, 0.32, 1)` | 全仓默认减速曲线：进入、响应、展开、箭头旋转、滑入 |
| `--ease-exit` | `cubic-bezier(0.4, 0, 1, 1)` | 离开曲线：比进入快约 30%，干净退场不拖沓 |
| `--ease-spring` | `cubic-bezier(0.34, 1.38, 0.64, 1)` | 轻微回弹：**仅限**极小确认图标（`+`→`✓`、导出 `✓`、日/月切换、计数微弹），严禁用于大容器 |
| `--duration-micro` | `90ms` | 按压（`:active`）、图标/行内单元格悬停、右键菜单行高亮 |
| `--duration-fast` | `120ms` | 菜单、Chip、旋转箭头、聚焦指示条、焦点淡入 |
| `--duration-base` | `180ms` | 侧栏折展、模态弹窗、胶囊出现、局部内容切换 |
| `--duration-exit` | `130ms` | 弹窗退场 |
| `--duration-emphasis` | `1200ms` | 购物车反向定位聚焦光环（`vp-locate-flash`） |

---

## 3. 性能与可打断约束

- **仅合成属性动画**：所有入场/展开/确认均只动 `opacity` 与 `transform`，不在长列表、500 张资产卡片或大表格行上动画 `height` / `margin` / `box-shadow`；表格行 `hover` 保持 0ms 瞬时响应。
- **高风险边界守卫**：顶层模块容器（`App.tsx`、`ParameterWorkbench.tsx`）保持纯 `opacity` 淡入（`.vp-fade-in`），绝不对含 `position: sticky` 或 `position: fixed` 的祖先节点施加 `transform`。
- **可打断性**：桌面主侧栏（`.vp-sidebar`）与资产池左浮窗（`.vp-backdrop` / `.vp-drawer-left`）改用 CSS 属性过渡，连续快捷键 `⌘\` / `⌘B` 打断时从当前中间帧自然折返。
- **减动效无障碍**：`@media (prefers-reduced-motion: reduce)` 禁用所有位移/缩放与脉冲环，保留颜色/透明度过渡与加载转圈（`.ant-spin-dot`）。

---

## 4. 实测性能基线（生产构建）

> 测量环境：`vite preview`（生产构建 `dist/`，port `4173`，1440×900 `@2x`，Playwright 无头 Chromium `chromium_headless_shell-1228`）；500 车型数据通过 `addInitScript` 注入 `window.__VPW_MOCK_FILES__` 与 `scripts/dev-mock/tauri-mock.js`。`requestAnimationFrame` 帧采样结果如下：

| 场景 | 采样帧数 | 平均 FPS | 平均帧耗时 (ms) | P95 帧耗时 (ms) | 最大单帧耗时 (ms) | >20ms 帧数 |
|---|---:|---:|---:|---:|---:|---:|
| 主侧栏连续折返（`a1_sidebar_interrupt`，6 次 90ms 连按） | 63 | 60.0 | 16.67 | 17.5 | 17.7 | 0 |
| 顶层页面连续切换（`a3_tab_switches`，4 页切换） | 79 | 60.0 | 16.65 | 17.5 | 17.8 | 0 |
| 500 车型网格高速滚动（`b1_scroll_500`） | 55 | 60.0 | 16.66 | 17.6 | 17.7 | 0 |
| 设置页 5 分区切换 + 全局搜索弹窗（`a2_settings_search`） | 225 | 49.6 | 20.17 | 33.4 | 50.0 | 44 |
| 500 车型分组展开/收起（`b2_group_toggle_500`，单次挂载/卸载 250 张卡片） | 69 | 48.0 | 20.81 | 66.7 | 116.4 | 4 |
| 500 车型上连续折返快速导航浮窗（`b3_nav_drawer_interrupt_500`，3 次 90ms `⌘B`） | 92 | 42.3 | 23.63 | 83.3 | 100.0 | 9 |

> 说明：滚动、主侧栏连续折返与顶层页面切换稳定 60.0 FPS（`>20ms` 掉帧数为 `0`）；设置/搜索弹窗受全屏 `.ant-modal-mask` `backdrop-filter: blur(2px)` 在无头软件光栅化下的全屏模糊合成耗时影响（最大单帧 `50.0 ms`）；500 车型下一次挂载 250 张卡片或重挂载左浮窗仅在首次 React 提交帧出现 4–9 帧波动，动效滑入/淡出阶段本身保持合成层驱动。
