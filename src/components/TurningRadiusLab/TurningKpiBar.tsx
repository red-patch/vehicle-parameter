import React from 'react';
import StatusDot, { type StatusTone } from '../common/StatusDot';
import FormulaPopover from '../common/FormulaPopover';
import {
  TURNING_PRESETS,
  type EnvelopeMode,
  type TurningGeometryResult,
  type TurningVehicleInput,
} from '../../utils/turningGeometry';

export interface TurningKpiBarProps {
  input: TurningVehicleInput;
  result: TurningGeometryResult;
  envelopeMode: EnvelopeMode;
  roleLabel: string;
}

const fmtM = (v: number | null | undefined, digits = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v.toFixed(digits)} m`;

const TurningKpiBar: React.FC<TurningKpiBarProps> = ({
  input,
  result,
  envelopeMode,
  roleLabel,
}) => {
  const presetSpec = TURNING_PRESETS[input.presetId] ?? TURNING_PRESETS.generic;
  const activeEnv =
    envelopeMode === 'safety' ? result.safetyEnvelope : result.regulationEnvelope;

  const regOuter = result.regulationEnvelope?.outerRadiusM ?? null;
  const redlinePass =
    regOuter !== null && regOuter <= presetSpec.redlineBodyOuterM + 1e-6;

  const complianceTone: StatusTone = !result.valid
    ? 'danger'
    : result.motionMode === 'crab'
      ? 'info'
      : result.gb1589.applicable && !result.gb1589.overallPass
        ? 'danger'
        : redlinePass
          ? 'success'
          : 'warning';

  const complianceText = !result.valid
    ? '参数异常'
    : result.motionMode === 'crab'
      ? '纯蟹行模式'
      : result.gb1589.applicable && !result.gb1589.overallPass
        ? 'GB 1589 超限'
        : redlinePass
          ? '满足法规与族群红线'
          : '超族群推荐红线';

  const effectiveHalfW =
    envelopeMode === 'safety'
      ? input.bodyWidthM / 2 + input.sideProtrusionM + input.safetyMarginM
      : input.bodyWidthM / 2;

  return (
    <div className="shrink-0 grid grid-cols-2 lg:grid-cols-5 gap-2">
      {/* KPI 1：第一层 轮心口径 */}
      <div className="rounded-lg border border-default surface-container px-3 py-2 flex flex-col justify-between gap-1">
        <div className="flex items-center justify-between gap-1 text-caption text-3">
          <span className="truncate">外前轮心 R_fo</span>
          <div className="flex items-center gap-1 shrink-0">
            <span className="truncate max-w-[60px]" title={input.name}>
              {roleLabel}
            </span>
            <FormulaPopover
              title="外前轮心转弯半径 R_fo"
              formula="R_fo = √[ (L − X_ICR)² + (|Y_ICR| + B_f / 2)² ]"
              substitution={
                result.icrX !== null && result.icrY !== null && result.wheelOuterRadiusM !== null
                  ? `L=${input.wheelbaseM.toFixed(2)} · B_f=${input.frontTrackM.toFixed(2)} · ICR=(${result.icrX.toFixed(2)}, ${result.icrY.toFixed(2)}) ⇒ R_fo = ${result.wheelOuterRadiusM.toFixed(3)} m`
                  : result.motionMode === 'crab'
                    ? `纯蟹行角 β=${result.crabAngleDeg.toFixed(1)}°，斜移扫掠宽 ${fmtM(result.crabSweptWidthM, 2)}`
                    : '直行状态（瞬心位于无穷远）'
              }
              note="车企宣传口径通常指外前轮接地中心半径 R_fo，不含前悬与车身外廓。"
            />
          </div>
        </div>
        <div className="text-base font-semibold text-1 tabular-nums">
          {result.motionMode === 'crab'
            ? `β ${result.crabAngleDeg.toFixed(1)}°`
            : fmtM(result.wheelOuterRadiusM, 3)}
        </div>
        <div className="text-caption text-3 tabular-nums truncate">
          {result.motionMode === 'crab'
            ? `蟹行扫掠宽 ${fmtM(result.crabSweptWidthM, 2)}`
            : `内轮 ${fmtM(result.wheelInnerRadiusM, 2)} · 中心 ${fmtM(result.centerRadiusM, 2)}`}
        </div>
      </div>

      {/* KPI 2：第二层 车身外廓扫掠 */}
      <div className="rounded-lg border border-default surface-container px-3 py-2 flex flex-col justify-between gap-1">
        <div className="flex items-center justify-between gap-1 text-caption text-3">
          <span className="truncate">
            {envelopeMode === 'safety' ? '安全外扫掠 R_safe' : '法规外廓 R_body'}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <span className="px-1 rounded surface-inset text-caption tabular-nums">
              通道 {fmtM(activeEnv?.corridorWidthM, 2)}
            </span>
            <FormulaPopover
              title={envelopeMode === 'safety' ? '安全外扫掠 R_safe' : '法规外廓 R_body'}
              formula="R_out = max(R_前外角, R_后外角)；通道宽 = R_out − R_in"
              substitution={
                activeEnv
                  ? `半宽 ${effectiveHalfW.toFixed(3)}m ⇒ R_out=${activeEnv.outerRadiusM.toFixed(3)}m · R_in=${activeEnv.innerRadiusM.toFixed(2)}m · 通道宽 ${activeEnv.corridorWidthM.toFixed(2)}m`
                  : '当前非圆周转向模式'
              }
              note={
                envelopeMode === 'safety'
                  ? `安全包络已叠加单侧突出物 ${Math.round(input.sideProtrusionM * 1000)}mm 与安全余量 ${Math.round(input.safetyMarginM * 1000)}mm。`
                  : '法规包络仅按车身主体尺寸（不含后视镜与安全余量）计算。'
              }
            />
          </div>
        </div>
        <div className="text-base font-semibold text-1 tabular-nums">
          {fmtM(activeEnv?.outerRadiusM, 3)}
        </div>
        <div className="text-caption text-3 tabular-nums truncate">
          内扫掠 {fmtM(activeEnv?.innerRadiusM, 2)} · 路缘 {fmtM(result.curbRadiusM, 2)}
        </div>
      </div>

      {/* KPI 3：外摆与内轮差 */}
      <div className="rounded-lg border border-default surface-container px-3 py-2 flex flex-col justify-between gap-1">
        <div className="flex items-center justify-between gap-1 text-caption text-3">
          <span className="truncate">车尾外摆 Δ_tail</span>
          <FormulaPopover
            title="车尾外摆与内轮差"
            formula="Δ_tail = R_后外角 − (|Y_ICR| + W_eff/2)；内轮差 = R_fi − R_ri"
            substitution={
              activeEnv && result.icrY !== null
                ? `后悬 L_r=${input.rearOverhangM.toFixed(2)}m ⇒ Δ_tail = ${activeEnv.tailSwingM.toFixed(3)}m · 内轮差 ${fmtM(result.innerWheelDiffM, 2)}`
                : '当前非圆周转向模式'
            }
            note="车尾外摆反映紧贴墙体起步满舵时车尾向外甩出的距离，国标限值货车 0.8m、轻客 0.6m。"
          />
        </div>
        <div className="text-base font-semibold text-1 tabular-nums">
          {fmtM(activeEnv?.tailSwingM, 3)}
        </div>
        <div className="text-caption text-3 tabular-nums truncate">
          内轮差 {fmtM(result.innerWheelDiffM, 2)}
        </div>
      </div>

      {/* KPI 4：典型场景最小路宽 */}
      <div className="rounded-lg border border-default surface-container px-3 py-2 flex flex-col justify-between gap-1">
        <div className="flex items-center justify-between gap-1 text-caption text-3">
          <span className="truncate">180° 掉头最小路宽</span>
          <FormulaPopover
            title="典型场景最小路宽"
            formula="W_180 = R_前外角 + R_后外角；W_90 = max(W_eff, R_out − R_in / √2)"
            substitution={
              activeEnv
                ? `180° 墙到墙掉头 ≥ ${activeEnv.uTurnMinWidthM.toFixed(2)}m · 90° 无倒角直角弯 ≥ ${activeEnv.lTurnMinWidthM.toFixed(2)}m`
                : '当前非圆周转向模式'
            }
            note="在「场景画板」可调节实际道路宽度与转角圆弧倒角 r_f 查看实时通过裕度。"
          />
        </div>
        <div className="text-base font-semibold text-1 tabular-nums">
          {fmtM(activeEnv?.uTurnMinWidthM, 2)}
        </div>
        <div className="text-caption text-3 tabular-nums truncate">
          90° 直角弯 {fmtM(activeEnv?.lTurnMinWidthM, 2)}
        </div>
      </div>

      {/* KPI 5：综合合规与红线判定 */}
      <div className="rounded-lg border border-default surface-container px-3 py-2 flex flex-col justify-between gap-1 col-span-2 lg:col-span-1">
        <div className="flex items-center justify-between gap-1 text-caption text-3">
          <span className="truncate">法规与红线判定</span>
          <div className="flex items-center gap-1 shrink-0">
            {result.gb1589.applicable && (
              <span className="tabular-nums">
                GB 1589 {result.gb1589.overallPass ? 'PASS' : 'FAIL'}
              </span>
            )}
            <FormulaPopover
              title="GB 1589 与族群红线判定"
              formula="GB 1589：R_body ≤ 12.5m ∧ R_in@12.5m ≥ 5.3m ∧ Δ_tail@12.5m ≤ 限值"
              substitution={
                result.gb1589.applicable
                  ? `R_body=${fmtM(regOuter, 2)} (红线≤${presetSpec.redlineBodyOuterM}m) · 12.5m内圆=${fmtM(result.gb1589.innerRadiusAt12_5M, 2)} · 外摆=${fmtM(result.gb1589.tailSwingAt12_5M, 3)}`
                  : '当前模式不适用圆周法规校核'
              }
              note="点击顶栏「计算逻辑与核验」可逐项查看 6 项几何与机械转角体检。"
            />
          </div>
        </div>
        <div className="text-body font-medium">
          <StatusDot tone={complianceTone}>{complianceText}</StatusDot>
        </div>
        <div className="text-caption text-3 tabular-nums truncate">
          红线 ≤ {presetSpec.redlineBodyOuterM} m · 外摆 ≤ {result.gb1589.tailSwingLimitM} m
        </div>
      </div>
    </div>
  );
};

export default TurningKpiBar;
