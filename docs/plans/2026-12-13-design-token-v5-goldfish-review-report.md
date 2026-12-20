# EGM Goldfish Review Report — VPW Design Token v5 规范与实施蓝图

- **TargetFile**: `docs/plans/2026-12-13-design-token-v5-blueprint-design.md`
- **SemanticTarget**: 全文（第 1–8 章）
- **Reviewers & Standards**:
  - `design_critic` → `feature-spec-standard`
  - `structural` → `feature-spec-standard`
  - `codebase_readiness` → `implementation-readiness-standard`
- **Convergence Rules**: 连续 2 轮 Clean Round（0 Critical / 0 Major）收敛，上限 5 轮。

---

## Round 1（2026-12-13）

- **Round Status**: **NOT CLEAN**（检出 6 项去重 Critical、5 项 Major、1 项 Minor；连续 Clean 轮次 `0 / 2`）
- **Decision Gate**: 用户选择 **Option 1**，全部 12 项修复已合入目标文档。

### 已采纳并修复清单（Applied）
- **Critical（`R1-01` ~ `R1-06`）**：全表面 WCAG 2.1 矩阵与临界色校准（`DC-01`, `ST-02`）；纯 ESM 数据源与 Tailwind 空格分隔 RGB 通道（`DC-03`, `ST-06`, `IR-01`）；移动端双暗色契约与组合 `darkMode`（`IR-02`, `IR-04`）；三档表格行高数学闭合与移动端热区隔离（`DC-05`, `ST-01`）；Phase 1 定位消除矛盾（`DC-02`, `ST-04`）；存量/领域迁移表 + `getThemeConfig` 兼容签名 + 防 FOUC 脚本（`ST-03`, `DC-04`, `IR-03`）。
- **Major & Minor（`R1-07` ~ `R1-12`）**：双模式焦点环（`DC-06`）；离线 OKLCH 校色与 `AccentPreset` 接口（`DC-07`）；9 级 Z-index 计数修正（`DC-08`, `IR-08`）；补齐抬升/粘性投影/动效精确值与移动端 `--m-*` 全量映射（`ST-05`, `ST-08`, `IR-05`, `IR-06`）；量化验收与 `check` 前置门禁（`ST-07`, `IR-07`）；5 层表面 + 1 材质表述与 3D 物理材质豁免（`ST-09`, `IR-09`）。

---

## Round 2（2026-12-13）

- **Round Status**: **NOT CLEAN**（检出 1 项 Critical、4 项有效 Major、3 项 Minor；连续 Clean 轮次 `0 / 2`）
- **Decision Gate**: 用户选择 **Option 1**，全部修复已合入目标文档。

### Reviewer Status
| Reviewer | Status | 有效新检出 |
|---|---|---|
| `design_critic` | `NEEDS_REVISION` | `DC2-01` ~ `DC2-05`（3 Major, 2 Minor） |
| `structural` | `NEEDS_REVISION` | `ST2-02`（1 Major）, `ST2-05`（1 Minor）；`ST2-01/03/04` 为摘要传参信息差（Settled） |
| `codebase_readiness` | `NEEDS_REVISION` | `IR2-01`（1 Critical）；`IR2-02` 基线棘轮正文已有，补齐 `Scene3D` 范围 |

### 已采纳并修复清单（Applied）
1. **`R2-01` (`IR2-01`) [Critical]**：`src/design-tokens/` 数据源改为 **`.js` + `.d.ts`**（利用 `"type": "module"` 实现原生 Node ESM 零依赖导入 + TS 5.9 自动绑定 `.d.ts`），并在 `eslint.config.js` 配置独立 ESM 规则块。
2. **`R2-02` (`DC2-01`) [Major]**：亮色 `--border-control` 压深至 `#7B8598`（Python 实测 L2/L4 `3.72:1`、L0 `3.47:1`、L3 `3.28:1`，全表面 ≥ 3.0:1）。
3. **`R2-03` (`DC2-02`) [Major]**：AntD `token.zIndexPopupBase` 锚定在 `1000`（对齐 `--z-drawer`），保留 AntD 原生递增（`1000–1120`），显式绑定 `context-menu: 1200` 与 `Message/Notification zIndexPopup: 1300`（`--z-toast`）。
4. **`R2-04` (`DC2-03`) [Major]**：首屏防 FOUC 脚本写入内联背景色后，在 React 挂载完成及每次主题切换时立即 `removeProperty('background-color')`，并纳入 `tokens.test.ts` 与 `--surface-1` 一致性断言。
5. **`R2-05` (`ST2-02`) [Major]**：`getThemeConfig(isDark, fontSizeOrScale = 13, accentPreset = 'obsidian-blue')` 补齐 `accentPreset` 兼容参数。
6. **Minor 收口（`DC2-04`, `DC2-05`, `ST2-05`, `IR2-02`）**：补齐 `--space-7: 28px`；明确 `--*-rgb` 空格分隔且在 `tokens.mobile-media.generated.css` 镜像暗色通道；明确虚拟滚动表禁止叠加 `size="small"`；明确 `cellPy` 为表格密度专用标量；补充 `< 100ms` 测量口径（`performance.now()` 至下一帧 `requestAnimationFrame`）与离线 HTML 归属第 ④ 端直接调用导出函数断言（不依赖 `dist/`）。

---

## Round 3（2026-12-13）

- **Round Status**: **CLEAN（1 / 2）**（0 Critical / 0 Major，6 项去重 Minor 建议；连续 Clean 轮次 `1 / 2`）
- **Decision Gate**: 用户选择 **Option 2**（合入 Minor 精修并执行 Round 4 严格双连零复审）。

### Reviewer Status
| Reviewer | Status | 检出情况 |
|---|---|---|
| `design_critic` | `PASS` | 0 Critical, 0 Major, 3 Minor（`DC3-01` ~ `DC3-03`） |
| `structural` | `PASS` | 0 Critical, 0 Major, 3 Minor（`ST3-01` ~ `ST3-03`） |
| `codebase_readiness` | `PASS` | 0 Critical, 0 Major, 4 Minor 实施提醒 |

### 已采纳并合入的 Minor 精修（Applied）
1. **双 `rAF` 性能测量口径（`DC3-01`, `ST3-03`）**：Phase 2 主题/密度切换 `< 100ms` 升级为 `rAF(() => rAF(...))`，覆盖样式重算与首帧提交。
2. **减弱动态效果兜底（`DC3-02`）**：`tokens.generated.css` 显式输出 `@media (prefers-reduced-motion: reduce)` 将非必要过渡时长收敛至 `0ms`。
3. **契约细节补齐（`DC3-03`, `ST3-01`, `ST3-02`, Codebase Minor）**：注明 `package.json` 中门禁 2（`src/design-tokens/__tests__/tokens.test.ts`）随 `npm run test` 执行；`fontSizeOrScale` 越界统一兜底至 `'medium'`；预留未来多强调色 `[data-accent='<id>']` CSS 覆写契约；`src/design-tokens/*.js` 相对导入强制 `.js` 后缀；确认 `tokens.generated.css` 保留 `--fs-aux` 兼容变量及 `vite.mobile.config.ts` dev 访问权限。

---

## Round 4（2026-12-13）

- **Round Status**: **CLEAN（2 / 2）— CONVERGED**（0 Critical / 0 Major / 0 Minor；连续 Clean 轮次 `2 / 2`，达成 EGM 严格收敛标准）

### Reviewer Status
| Reviewer | Status | 检出情况 |
|---|---|---|
| `design_critic` | `PASS` | 0 Critical, 0 Major, 0 Minor |
| `structural` | `PASS` | 0 Critical, 0 Major, 0 Minor |
| `codebase_readiness` | `PASS` | 0 Critical, 0 Major, 0 Minor |

## 最终收敛结论

- 历经 4 轮独立零上下文 Goldfish 评审（共关闭 7 项 Critical、9 项 Major、10 项 Minor），在 Round 3 与 Round 4 达成**连续 2 轮全员 `PASS`（0 Critical / 0 Major）**。
- 蓝图 `docs/plans/2026-12-13-design-token-v5-blueprint-design.md` 已定稿，可直接启动 **Phase 1（SSOT 底座、构建脚本、5 端色值收敛与三道门禁）** 工程实施。
