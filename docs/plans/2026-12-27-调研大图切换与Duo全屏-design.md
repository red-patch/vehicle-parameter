# 通用现场调研 · 大图上下滑切换素材与 Duo 宽屏全屏查看

> 2026-12-27 ｜ 已实施
> 前置：[iPhone Duo 交互设计 V5](2026-12-26-调研折叠屏交互-design.md) · [通用现场调研采集与归档方案](2026-12-25-通用现场调研采集与归档-design.md)

## 问题

1. 大图标注弹窗（`SurveyAnnotatorModal`）一次只接收一条素材：看完第 3 张想看第 4 张，得关掉弹窗、回时间轴找到它、再点开。现场连续拍摄几十张时这条往返路径是主要摩擦。
2. iPhone Duo 宽屏（>=760px）下弹窗仍是手机的单列布局：图片被 `max-height: 52vh` 压成中间一小块，上下各留大片空白，右侧也整块空着——宽屏没有任何「大图优先」的收益。

## 一、大图上下滑切换素材

### 导航序列（纯函数）

`src/utils/fieldSurvey/navSequence.ts`，导出 `buildNavSequence` / `navIndex` / `neighborOf`（并进 `fieldSurvey/index.ts`）。输入是时间轴展示顺序的 `orderedMedia` + 当前打开的素材 id：

| 规则 | 取值 |
|---|---|
| 顺序 | `orderIndex` 优先，再 `capturedAtMs`（与 FieldSurveyView 的 `orderedMedia` 同口径，函数内部自己再排一次，不依赖调用方） |
| 废片 | `excluded` 过滤掉，**但当前打开的那一条即使已标废片也留在序列里**（否则标完废片指示条会变成 0 / N，也滑不回正常素材） |
| 时间不可信 | `capturedTimeSource === 'file_mtime'` 的 `dayKey` 视为 `''`，并整体排到序列末尾（与 `timelineMatrix` 的「时间未知」分段一致，避免补录素材插进真实拍摄时段打乱日期提示） |
| 覆盖范围 | 照片、视频、语音一视同仁（按钮三种都能切；手势只对照片，见下） |

每条产出 `{ id, dayKey, timestampMs, kind }`。`navIndex` 找不到返回 `-1`，`neighborOf(items, id, ±1)` 到边界返回 `null`——边界语义在纯函数里定死，弹窗只负责把 `null` 解释成「禁用 / 回弹 / 关闭」。

### 弹窗侧

- `FieldSurveyView` 用 `useMemo`（依赖 `activeProject` / `editingMediaId`）算序列，传 `navItems` 与 `onNavigate = setEditingMediaId`；弹窗自己不认识项目结构。
- **常驻指示条**（舞台区域内绝对定位 overlay，`pointer-events:none`，只有指示条本体 `auto`）：`‹ 3 / 77 ›` + 日期时间。日期取 `dayKey` 的 `MM-DD`、时间取 `formatTimeParts(capturedAtMs).hm`；`dayKey` 为空显示「时间未知」而不是编一个日期。跨天切换时日期会变，这是用户唯一能看出「已经跨到第二天」的线索。
- 窄屏（<760px）指示条下方再给一行小字「上滑下一条 · 下滑上一条」，宽屏由 CSS 隐藏；非照片素材不显示这行（手势不生效，说了是假的）。
- **‹ › 是按钮**（`aria-label` 「上一条」「下一条」），到边界 `disabled`；视频 / 语音只能靠它们切。

### 手势判定

只在 `kind === 'photo'` 且 `mode === 'view'` 且 `zoomScale <= 1.05` 时参与：

```
|dy| >= |dx| 且 dy <= -60  → 下一条
|dy| >= |dx| 且 dy >=  60  → 上一条
第一条继续下滑，dy > 80（沿用整窗下拉关闭的位移阈值）→ 关闭弹窗
其余（含到边界继续滑）→ 回弹，不切换
```

- **横向主导的拖动不参与**（`|dy| < |dx|` 直接清掉位移），留给后续左右手势，不抢。
- **橡皮筋**：有相邻素材时 1:1 跟手（`translateY(dy)`），到边界按 0.35 阻尼（`SWIPE_EDGE_DAMPING`），松手一律归零回弹。位移作用在 `.m-survey-stage` 上（和 `pan` 同一个 transform，`pan.y + swipeOffsetY`），不是整窗。
- **第一条的下拉关闭保留原语义**：此时位移仍走 `dismissOffsetY`（整窗 translateY + 淡出），阈值仍是 80px。这一条是刻意的——「下滑」在第一条不再有「上一条」可去，沿用用户已经学会的下拉关闭。
- **zoom > 1.05 时仍只平移**，不切换也不关闭；**标尺寸 / 图钉模式**的指针事件在 `pointerdown` 就分流了，压根不会设 `panStartRef`，因此不触发切换。
- 阈值判定放在 `pointerup`（用 `panStartRef` 算总位移），不是「移动中累积到阈值就切」——手指在半路反悔还能滑回来。

### 切换前收尾

1. 先 `flushCaption()`（与关闭弹窗同一条路径，文字备注不随切换丢）；
2. `voiceActive`（语音备注录制中）→ `onNotify('请先停止语音备注')` 并**不切换**。切走会卸载 `SurveyVoiceRecorder`、强制停录并丢掉这段语音，和 `handleSafeClose` 是同一条判断；
3. 通过后 `triggerHaptic('light')` + `onNavigate(id)`。

`SurveyVoiceRecorder` 为此新增可选 `onRecordingChange`（录制状态外泄，卸载时补一次 `false`，避免宿主拿着过期的「还在录」）。

### 切换后状态重置

`useEffect([item.id, item.kind, anchorView])` 原本把 `mode` 重置成照片的默认值 `dimension`——那样每滑一条都要再点一次「看图缩放」才能继续滑。改为：若这次 `item` 变化来自导航（`navSwitchRef`），照片保持 `view` 模式；其余情况仍走原默认值。同时新增 `setSwipeOffsetY(0)`，避免上一条的拖拽位移残留到新素材。

## 二、iPhone Duo 宽屏（>=760px）大图优先

结构上只加一层：body 里除舞台以外的所有内容包进 `.m-survey-modal-side`。

- **窄屏**：`.m-survey-modal-side { display: contents }` —— 完全退出盒模型，子元素照旧是 `.m-survey-modal-body` 的 flex 子项，`gap: 12px` 照常生效，布局与改动前逐像素一致。顶栏的「编辑/收起」按钮窄屏 `display: none`。
- **宽屏**（`@media (min-width: 760px) and (min-height: 520px)`；`min-height` 是为了极矮窗口下不把面板挤成一条缝）：
  - **收起态（默认，`panelOpen=false`）**：body 只留舞台，`padding: 0`、`overflow: hidden`、`gap: 0`；舞台 `flex: 1` 铺满 body 的全部宽高，图片 `max-height: calc(100dvh - 顶栏高)` 撑满可用高度，不再有 52vh 的空白。
  - **展开态（`.m-survey-modal-body-open`）**：body 变 `grid`，`1.4fr / minmax(340px, 1fr)` 两栏，`grid-template-rows: 100%` 让两栏都撑满 body 高度（不再有 `grid-row: 1 / span 3` 那种空行与底部留白）；舞台列 `height: 100%`，面板列 `overflow-y: auto` 自己滚；body 本身仍然 `overflow: hidden`，不整体滚动。
  - 顶栏「编辑 / 收起」带 `aria-expanded`；「标为废片」留在顶栏原位，两者放进同一个 `.m-survey-modal-actions` 组。
- `panelOpen` 是弹窗内部 state，切换素材时弹窗不卸载，所以**同一次打开期间保持展开/收起**。

### 坐标体系为什么不变

`.m-survey-stage` 仍是 `width: fit-content`，紧贴 `<img>` 的实际像素盒；宽屏只改「可用高度」这一个约束（`max-height` 从 `52vh` 换成 `calc(100dvh - 顶栏高)`），图片依旧 `width: auto; height: auto`，宽高比由图片自身决定。所以 `img.getBoundingClientRect()` 与归一化坐标（图钉 `xNorm/yNorm`、尺寸线端点）的换算关系一个字节都没动——**没有引入 `object-fit`**，也就不会出现「图片盒比像素盒大、点在图钉旁边的黑边上坐标偏移」的老问题。`100dvh` 而非 `100vh`：iOS 上地址栏/底部条会变，`dvh` 才是实际可视高度。

## 取舍

- **序列在 FieldSurveyView 算，不在弹窗算**：弹窗只拿到一条 `item`，让它在弹窗里反查项目结构会把「弹窗」变成第二个时间轴；纯函数 + `navItems` 入参也让序列规则能被单测直接锁死。
- **第一条的下滑仍是关闭**，不改成「回弹」：两件事共用一个手势，靠「有没有上一条」分流；代价是第一条上的下滑语义与其他位置不同，靠指示条的 `1 / N` 和已有的下拉位移反馈提示。
- **手势只管照片**：视频要拖进度条、语音要听，上下滑与它们本来的手势冲突；这两类用 ‹ › 按钮切，并且不显示那行手势提示。
- **宽屏默认收起面板**：现场大图模式的主要动作是「看图、比图、切下一条」；标注（尺寸/图钉/归属）是间歇动作，按需展开一次即可，展开状态在本次弹窗内保持。代价是切到「拖拽拉尺寸线」必须先展开面板——比窄屏多一次点击，换来的是默认状态下 100% 的可用画面。

## 已知边界

- 语音备注录制中**关闭**弹窗仍会丢这段录音（本次只拦了「切换素材」，关闭沿用既有行为，未改）。
- 弹窗打开时若该素材刚被标为废片，它仍留在序列里直到关闭弹窗——这是废片保留规则的必然结果，不是漏过滤。

## 验证

`npx vitest run src/mobile src/utils/fieldSurvey src/__tests__/uiConsistency.test.ts`（含新增 `navSequence.test.ts` 11 例、`SurveyAnnotatorModal.test.tsx` 11 例）、`npx eslint <改动文件>`、`npm run typecheck`、`npm run tokens:hygiene`、`npm run build:mobile`。
