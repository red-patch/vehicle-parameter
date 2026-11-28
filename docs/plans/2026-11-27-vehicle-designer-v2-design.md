# 整车设计 2.0（L4 无人车概念设计与参数推演工作台）— 设计方案

> 日期：2026-11-27 ｜ 状态：**已实施**
> 前置文档：`docs/plans/2026-10-12-vehicle-designer-migration-plan.md`、`docs/plans/2026-11-22-桌面工作台UI与交互语法升级-design.md`

---

## 1. 背景与痛点

初代「整车设计」模块由外部几何试算器整块迁入，存在三类核心问题：
1. **视觉与工作台割裂**：2D 画布写死纯白底与糖果色块，3D 场景采用灰底与原生 HTML 按钮/emoji，暗色模式下体验断层；3D 车轮半径写死 `0.36m` 未跟随轮胎规格。
2. **体验与交互粗糙**：滑块每次 `input` tick 直接压栈导致 50 步撤销历史瞬间耗尽；参数变更无联动因果反馈；左栏与右栏重复展示告警；底栏内联文本导入挤压方案列表。
3. **L4 产品推演联动链缺失**：缺少底盘约束锁定、目标容积反推、后悬变动→离去角闭合更新（旧版缺陷），更缺乏三电续航、质量轴荷、转弯半径、感知盲区、标准载具装载与法规红线的跨系统耦合。

---

## 2. 架构与五大耦合引擎

1. **引擎纯函数层（`src/components/VehicleDesigner/engine/`）**
   - `presets.ts`：6 套 L4 多形态预设模板（城配 5 方 / 8 方、冷链 4 方、园区 3 方 4WS、无人清扫、零售巡检）、5 种标准载具与 4 套法规场景红线。
   - `solver.ts`：统一求解 `applyParamEdit`（支持 `lockLength` / `lockOverhangs`、锁定外廓红线、闭合前后通过角、形态联动壁厚与功耗）与 `applyTargetVolume`（三轴容积反推），并生成可读因果 `LinkageDelta[]`。
   - `deriveParams.ts`：`deriveAllMetrics` 全量计算质量轴荷、风阻/滚阻/L4 智驾功耗续航、2WS/4WS 最小转弯半径与爬坡度、前向近场盲区与货厢后向遮挡、标准载具最优装载排布；`normalizeParams` 兼容历史存档。
   - `healthChecks.ts`：`evaluateHealth` 输出 11 类工程冲突与法规红线检查，支持参数定位与一键修复补丁。
   - `assetBridge.ts` & `designReport.ts`：实现资产库参数基准双向映射、HTML 方案简报（含内嵌 SVG）与 Markdown PRD 规格书导出。
2. **精密 CAD 三视图 + 3D 升级**
   - 新增 `Canvas/cadTheme.ts` 明暗双套工程图纸配色，新增 `Canvas/TopView.tsx`（转弯轨迹圆 + 装载排布矩阵 + 4WS 转向示意），升级 `SideView.tsx`（电池剖视 + 感知盲区锥 + 标注分层去重叠）、`FrontView.tsx`（质心 CG 与稳定角）、`Vehicle3D.tsx`（真实轮径胎宽 + Antd 浮动标注控制 + 3D 盲区指示，升级至 `three@0.187.0`）。
3. **交互工作台重构**
   - 滑块分离 `previewChange` / `commitSlider` 修复撤销栈；4 域分栏与跨全量参数搜索；底部因果条；右栏 L4 决策驾驶舱；多方案指标对比抽屉 `CompareDrawer`；从资产库导入基准 `ImportAssetModal`；复用 `SaveAssetModal` 另存为资产草稿。
4. **护栏清零与快捷键扩展**
   - 视图快捷键扩展为 `1` 侧视 / `2` 俯视 / `3` 前视 / `4` 3D；同步更新 `src/constants/shortcuts.ts`；清零 `uiConsistency.test.ts` 中 `VehicleDesigner` 的全部 R14 历史豁免。
