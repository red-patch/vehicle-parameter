# EGM Review Report: VPW 通用多传感器布置与 3D 立体盲区仿真设计方案

- **目标文档**：`docs/plans/2026-12-15-multi-sensor-3d-blindspot-design.md`
- **评审方法**：Elephant-Goldfish Model (`egm-review-loop`)
- **收敛标准**：连续 2 轮（`2 / 2`）所有独立 Goldfish 审计员均达到 `CLEAN`（0 Critical、0 Major），上限 5 轮
- **当前进度**：**Round 4 已修复（v5） → 启动 Round 5 终审**

---

## Round 1 汇总与修复记录

| 审计员角色 | 评审标准 | 状态 | Critical | Major | Minor |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `design_critic` | `feature-spec-standard` | **NOT CLEAN** | 5 | 6 | 2 |
| `structural` | `feature-spec-standard` | **NOT CLEAN** | 4 | 4 | 2 |
| `codebase_readiness` | `implementation-readiness-standard` | **NOT CLEAN** | 5 | 5 | 1 |

Round 1 去重归并共 **16 项**（11 Critical · 4 Major · 1 Minor），用户确认全部采纳并在 v2 中全部修复（`R1-01`–`R1-16`）。

---

## Round 2 汇总与修复记录

| 审计员角色 | 评审标准 | 状态 | Critical | Major | Minor |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `design_critic` | `feature-spec-standard` | **NOT CLEAN** | 0 | 3 | 2 |
| `structural` | `feature-spec-standard` | **NOT CLEAN** | 0 | 4 | 2 |
| `codebase_readiness` | `implementation-readiness-standard` | **CLEAN** | 0 | 0 | 2 |

Round 2 实现 **0 Critical**，去重归并共 **9 项**（5 Major · 4 Minor），经用户确认全部采纳并在 v3 中全部修复（`R2-01`–`R2-09`）：
- **R2-01 (Major)**：`rectilinear` Zod `superRefine`（`<=165°` / `<=80°`）+ 引擎/3D 钳位 + 编辑器截断提示 → **FIXED**
- **R2-02 (Major)**：四向严格车体投影宽内从 `d=0` 扫描 + 新增 `cornerMaxBlindM` 径向射线 → **FIXED**
- **R2-03 (Major)**：`useSensorBlindSpot` 拆分 Canonical Baseline 与 HUD View + `evaluateCanonicalFrontBlindSpotM` 纯 TS 共享入口 → **FIXED**
- **R2-04 (Major)**：统一 `resolveActiveSensorKit` 单渲染通道、移除旧 3D 双轨图元、首次编辑物化、`sensorKit` 存在时隐藏旧 3 字段 → **FIXED**
- **R2-05 (Major)**：多车 `clipped_side_by_side` 按对比车 `id + params` 独立 `useMemo` 稳态缓存以 `Record<string, BlindSpotGrid>` 下发 → **FIXED**
- **R2-06–R2-09 (Minor)**：`fisheye` 无条件 `phi_v` 校验、`roof_front` `z = pH + fmH` 共面、载体解绑欧拉角反解 + `sizeMm` 必填 + OBB 求交、`tokenColors.ts` 主题失效缓存 + `setRGB` 兜底 → **FIXED**

---

## Round 3 汇总与修复记录

| 审计员角色 | 评审标准 | 状态 | Critical | Major | Minor |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `design_critic` | `feature-spec-standard` | **NOT CLEAN** | 0 | 1 | 0 |
| `structural` | `feature-spec-standard` | **CLEAN** | 0 | 0 | 0 |
| `codebase_readiness` | `implementation-readiness-standard` | **CLEAN** | 0 | 0 | 0 |

Round 3 仅剩 **1 项 Major**（0 Critical · 0 Minor），经用户确认修复并在 v4 中落地：
- **R3-01 / DC3-01 (Major, §2.3)**：对齐 `camera` 缺省 `fovModel` 推导边界与 `rectilinear` 校验上限（`hFovDeg > 165 || vFovUpDeg > 80 || vFovDownDeg > 80 -> 'fisheye'`）→ **FIXED**

---

## Round 4 汇总与修复记录

| 审计员角色 | 评审标准 | 状态 | Critical | Major | Minor |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `design_critic` | `feature-spec-standard` | **NOT CLEAN** | 1 | 3 | 1 |
| `structural` | `feature-spec-standard` | **CLEAN** | 0 | 0 | 3 |
| `codebase_readiness` | `implementation-readiness-standard` | **CLEAN** | 0 | 0 | 1 |

Round 4 去重归并共 **7 项**（1 Critical · 3 Major · 3 Minor），经用户确认全部采纳并在 v5 中全部修复：
- **R4-01 (Critical, §2.1)**：修正载体解绑欧拉角反解符号为 `pitch = asin(clamp(R[2][0], -1, 1))` 并补齐 `|R[2][0]| >= 1 - 1e-6` 万向节锁分支 → **FIXED**
- **R4-02 (Major, §2.4)**：新增 `deriveLegacySensorKit(params)` 确定性映射表（主激光 + 可选前补盲激光 + 有限值/区间钳位）→ **FIXED**
- **R4-03 (Major, §2.3)**：Zod 通用边界补齐单侧上界 `0 <= vFovUpDeg <= 90`、`0 <= vFovDownDeg <= 90` → **FIXED**
- **R4-04 (Major, §2.2)**：`roof_front` 锚点公式列 `Z` 分量对齐为 `fmL > 0 ? pH + fmH : H` → **FIXED**
- **R4-05 (Minor, §4.4)**：细化四向/四角首格覆盖与连续容错状态机、明确欧氏距离 `d_edge`、明确 `occlusionDiagnostics` 独立评估全部启用传感器 → **FIXED**
- **R4-06 (Minor, §2.3)**：Zod v4 直接使用 `z.number()` 替代冗余 `.finite()` → **FIXED**
- **R4-07 (Minor, §6)**：T02/T03 交付文件列显式补全 `VehicleDesigner.tsx`、`INITIAL_PARAMS`、预设切换保留与 MCP 接线 → **FIXED**

---

## Round 5（终轮）汇总与收口记录

| 审计员角色 | 评审标准 | 状态 | Critical | Major | Minor |
| :--- | :--- | :--- | :---: | :---: | :---: |
| `design_critic` | `feature-spec-standard` | **CLEAN** | 0 | 0 | 1 |
| `structural` | `feature-spec-standard` | **NOT CLEAN** | 0 | 1 | 1 |
| `codebase_readiness` | `implementation-readiness-standard` | **CLEAN** | 0 | 0 | 2 |

Round 5 去重归并共 **4 项**（0 Critical · 1 Major · 3 Minor），经用户确认全部采纳并在 v6 终版中落地，随即进入 T01–T05 实施阶段：
- **R5-01 (Major, §4.3 / §5.1 / §5.3)**：拖拽预览期冻结 Canonical Baseline（`0.15m`），仅计算 `0.30m` HUD 预览切片，松手 commit 或 `100ms` 防抖后再统一重算基准态并回写 `frontBlindSpotM` / `healthChecks` → **FIXED**
- **R5-02 (Minor, §4.2)**：FOV 判据总入口增加零距离守卫 `if (r < 1e-9) return sensor.minRangeM === 0;` 防止 `0 / 0 = NaN` → **FIXED**
- **R5-03 (Minor, §5.1)**：`tokenColors.ts` 无 DOM 兜底显式指定 `THREE.SRGBColorSpace` → **FIXED**
- **R5-04 (Minor, §2.1 / §2.3 / §4.1 / §5.3)**：统一术语为 `SensorMountGroup` 与 `localOffsetMm / offsetMm (X,Y,Z)` → **FIXED**
