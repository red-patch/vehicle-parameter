# EGM Goldfish Review Report — 智驾场景可视化中心设计方案与实施计划

- **TargetFile**: `docs/plans/2026-12-14-adas-scenario-visualizer-design.md`
- **SemanticTarget**: 全文（第 1–9 章：问题陈述、架构决策、本地存储与 MCP 契约、Scene DSL v1、视觉/导出、AI 双层资产、6 标杆预设与 6 张垂直切片 Ticket）
- **Reviewers & Standards**:
  - `design_critic` → `feature-spec-standard`
  - `structural` → `feature-spec-standard`
  - `codebase_readiness` → `implementation-readiness-standard`
- **Convergence Rules**: 连续 2 轮 Clean Round（0 Critical / 0 Major）收敛，上限 5 轮。

---

## Round 1（2026-12-14）

- **Round Status**: **NOT CLEAN**（检出 8 项去重 Critical、8 项 Major、3 项 Minor；连续 Clean 轮次 `0 / 2`）
- **Decision Gate**: 用户选择 **Option 1**，全部 19 项修复（`R1-01` ~ `R1-19`）已合入目标文档，并启动 Round 2 复审。

### Reviewer Status
| Reviewer | Standard | Status | 原始检出 |
|---|---|---|---|
| `design_critic` | `feature-spec-standard` | `NEEDS_REVISION` | 4 Critical, 6 Major, 2 Minor |
| `structural` | `feature-spec-standard` | `NEEDS_REVISION` | 5 Critical, 2 Major, 1 Minor |
| `codebase_readiness` | `implementation-readiness-standard` | `NEEDS_REVISION` | 3 Critical, 4 Major, 1 Minor |

---

## Round 2（2026-12-14）

- **Round Status**: **NOT CLEAN**（检出 6 项去重 Critical、7 项 Major、3 项 Minor；连续 Clean 轮次 `0 / 2`）
- **Decision Gate**: 用户选择 **Option 1**，全部 16 项修复（`R2-01` ~ `R2-16`）已合入目标文档，并启动 Round 3 复审。

### Reviewer Status
| Reviewer | Standard | Status | 原始检出 |
|---|---|---|---|
| `design_critic` | `feature-spec-standard` | `NEEDS_REVISION` | 1 Critical, 5 Major, 2 Minor |
| `structural` | `feature-spec-standard` | `NEEDS_REVISION` | 4 Critical, 4 Major, 3 Minor |
| `codebase_readiness` | `implementation-readiness-standard` | `NEEDS_REVISION` | 3 Critical, 4 Major, 3 Minor |

---

## Round 3（2026-12-14）

- **Round Status**: **NOT CLEAN**（三路全员 **0 Critical**，检出 4 项 Major、5 项去重 Minor；`design_critic` 与 `codebase_readiness` 率先达成 **`CLEAN`**；连续 Clean 轮次 `0 / 2`）
- **Decision Gate**: 用户选择 **Option 1**，全部 9 项修复（`R3-01` ~ `R3-09`）已合入目标文档，并启动 Round 4 复审。

### Reviewer Status
| Reviewer | Standard | Status | 原始检出 |
|---|---|---|---|
| `design_critic` | `feature-spec-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 4 Minor |
| `structural` | `feature-spec-standard` | `NEEDS_REVISION` | **0 Critical**, 4 Major, 3 Minor |
| `codebase_readiness` | `implementation-readiness-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 3 Minor |

---

## Round 4（2026-12-14）

- **Round Status**: **`CLEAN`**（三路全员 **0 Critical、0 Major**，检出 5 项去重 Minor 防御性精修；连续 Clean 轮次 **`1 / 2`**）
- **Decision Gate**: 用户选择 **Option 1**，已合入 `R4-01` ~ `R4-05` 全部 5 项 Minor 精修并启动 Round 5 终审验证连续 `2 / 2` Clean 收敛。

### Reviewer Status
| Reviewer | Standard | Status | 原始检出 |
|---|---|---|---|
| `design_critic` | `feature-spec-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 3 Minor |
| `structural` | `feature-spec-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 3 Minor |
| `codebase_readiness` | `implementation-readiness-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 3 Minor |

### 已采纳并修复清单（Applied）
1. **`R4-01` (`DC4-01`, `DC4-02`, `SA4-01`) [Minor]**：`fileName` 统一小写归一化并拦截首个 `.` 前 stem 的 Windows 保留设备名；`preset-*` 前缀执行迭代剥离并复验 `id` 正则与保留字。
2. **`R4-02` (`SA4-02`) [Minor]**：`effectiveStepIndex` 增加 `Number.isFinite(activeStepIndex)` 非有限值兜底（回落 `0`）。
3. **`R4-03` (`SA4-03`) [Minor]**：纵向四元组 `{L, wb, fo, ro}` 局部覆写明确唯一残差吸收项优先为 `rearOverhangM`。
4. **`R4-04` (`CR4-02`) [Minor]**：Tauri v2 `src-tauri/capabilities/*.json` 同时声明 `$APPDATA/adas-scenarios` 与 `$APPDATA/adas-scenarios/**`。
5. **`R4-05` (`CR4-03`, `DC4-03`) [Minor]**：`readFile()` 拼装 Base64 Data URL 显式映射 MIME 类型，仅缓存当前激活场景并切走释放；`focus` 同步扩展至 `scene.json` + `assets/`。

---

## Round 5（2026-12-14 · 终审收敛）

- **Round Status**: **`CLEAN`**（三路全员 **0 Critical、0 Major**，检出 5 项去重非阻塞实施备忘；连续 Clean 轮次 **`2 / 2` · 正式收敛**）
- **Final Verdict**: 设计规范与 6 张垂直切片实施计划全部定稿，进入 Ticket 01 编码落地。

### Reviewer Status
| Reviewer | Standard | Status | 原始检出 |
|---|---|---|---|
| `design_critic` | `feature-spec-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 3 Minor |
| `structural` | `feature-spec-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 3 Minor |
| `codebase_readiness` | `implementation-readiness-standard` | **`CLEAN`** | **0 Critical, 0 Major**, 2 Minor |

### 实施阶段非阻塞备忘（Non-Blocking Implementation Notes）
1. **`R5-01` (`DC5-02`, `SA5-02`) [Minor]**：车辆纵向四元组 `{L, wb, fo, ro}` 局部覆盖时，仅在当前层级未显式指定 `ro` 时由 `rearOverhangM = L - wb - fo` 吸收残差；若显式指定了 `ro`，直接进入 `Math.abs(fo + wb + ro - L) <= 1e-6` 校验，失配时整组回退上一有效层级并输出 `diagnostics[]`。
2. **`R5-02` (`CR5-01`) [Minor]**：Ticket 03 核验 `src-tauri/capabilities/*.json` 时，一并确认用户自定义 `libraryPath` 目录已通过 Tauri `fs_scope` 放行。
3. **`R5-03` (`DC5-01`, `CR5-02`) [Minor]**：Ticket 05/06 实现 `save_adas_scenario` 时复用 §5.2 资产体积常量（单资产解码 `<=10MB`、总资产解码 `<=20MB`），并沿用 `.tmp.<ts>.<randomHex8>` + 原子 `rename` 协议。
4. **`R5-04` (`SA5-01`, `SA5-03`) [Minor]**：`forkDraft` 显式 Save 按最终 `scene.json` 实际引用的资产集合裁剪复制；外部变更检测聚合 `assets/*` 各文件的 `(fileName, mtime, size)`，兼容 Windows NTFS 目录 `mtime` 行为。
5. **`R5-05` (`DC5-03`) [Minor]**：对 `preset-*` 剥离后仍不合法的 ID，MCP 侧保持返回 `INVALID_ID`，桌面端导入 UI 允许用户重命名 ID 后继续。
