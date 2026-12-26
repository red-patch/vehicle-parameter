import { useState } from 'react';
import { Button, InputNumber, Segmented } from 'antd';
import { LIGHT_DOCK_PALETTE as P } from '../../design-tokens';
import type { DockFitScenario, DockFitEvaluation, TailgateParams } from '../../utils/dockFit/types';
import { cutSides, shoulderGap, invalidCut, ribConflicts, tipBounds } from '../../utils/dockFit/notch';
import { solveNotches, shoulderMetrics } from '../../utils/dockFit/notchSolver';

function Outline({ gate }: { gate: TailgateParams }) {
  const width = gate.widthMm ?? 1840,
    length = gate.lengthMm ?? 1500;
  const scale = Math.min(196 / width, 100 / length);
  const x = 116 - (width * scale) / 2,
    y = 12 + length * scale,
    end = 232 - x;
  const [l, r] = cutSides(gate).map((a) => ({ w: a.w * scale, d: a.d * scale }));
  const square = gate.notchShape === 'square';
  const path = [
    'M',
    x,
    12,
    'H',
    end,
    'V',
    y - r.d,
    ...(square ? ['H', end - r.w] : []),
    'L',
    end - r.w,
    y,
    'H',
    x + l.w,
    ...(square ? ['V', y - l.d] : []),
    'L',
    x,
    y - l.d,
    'Z',
  ].join(' ');
  const hits = ribConflicts(gate);
  return (
    <svg viewBox="0 0 232 132" className="block w-full" role="img" aria-label="从仓内看向车尾，板尖在下方">
      <rect
        x={x}
        y={12}
        width={end - x}
        height={y - 12}
        fill={P.interference}
        fillOpacity={0.24}
        stroke={P.interference}
        strokeDasharray="3 3"
      />
      <path d={path} fill={P.tailgateBody} stroke={P.tailgateStroke} />
      {gate.ribs.map((r) => (
        <rect
          key={r.id}
          x={116 - (r.yCenterMm + r.widthMm / 2) * scale}
          width={r.widthMm * scale}
          y={12 + r.xStartFromRootMm * scale}
          height={Math.max(0, r.xEndFromRootMm - r.xStartFromRootMm) * scale}
          fill={hits.includes(r) ? P.interference : P.ribBody}
        />
      ))}
      <g fontSize={11} fill="currentColor" textAnchor="middle">
        <text x="116" y="10">
          根轴
        </text>
        <text x="116" y={y + 15}>
          板尖
        </text>
        <text x="9" y={y + 1}>
          左
        </text>
        <text x="223" y={y + 1}>
          右
        </text>
      </g>
    </svg>
  );
}
export default function NotchFields({
  scenario: s,
  evaluation,
  change,
}: {
  scenario: DockFitScenario;
  evaluation: DockFitEvaluation;
  change: (s: DockFitScenario) => void;
}) {
  const t = s.tailgate;
  const [preview, setPreview] = useState<{
    ev: DockFitEvaluation;
    result: ReturnType<typeof solveNotches>;
  } | null>(null);
  const result = preview?.ev === evaluation ? preview.result : null;
  const candidate = result?.candidate;
  const gate = candidate ?? t;
  const problem = invalidCut(gate);
  const { lo, hi } = tipBounds(gate);
  const conflicts = ribConflicts(gate);
  const metrics = shoulderMetrics({ ...s, tailgate: gate }, evaluation.finalDocking.pose);
  const update = (patch: Partial<TailgateParams>) => change({ ...s, tailgate: { ...t, ...patch } });
  const input = (
    label: string,
    value: number | null,
    set: (v: number | null) => void,
    min = 0,
    max = 50000,
  ) => (
    <label className="flex items-center justify-between gap-1">
      <span>{label}</span>
      <InputNumber
        size="small"
        aria-label={label}
        min={min}
        max={max}
        style={{ width: 85 }}
        value={value}
        onChange={set}
        placeholder="待测"
      />
    </label>
  );
  const edit = (
    key: 'leftCutMm' | 'leftDepthMm' | 'rightCutMm' | 'rightDepthMm' | 'notchMarginMm',
    label: string,
  ) => input(label, t[key] ?? 0, (v) => update({ [key]: v ?? 0 }), 0, key === 'notchMarginMm' ? 500 : 50000);
  const solve = (shape: 'square' | 'diagonal') =>
    setPreview({ ev: evaluation, result: solveNotches(s, evaluation, shape) });
  const shoulderHits = evaluation.fullProcess.allInterferences.filter(
    (h) =>
      [h.partA, h.partB].some((id) => id.startsWith('dock_shoulder')) &&
      [h.partA, h.partB].some((id) => id.startsWith('tailgate')),
  );
  return (
    <div className="space-y-2 text-2" style={{ fontSize: 'var(--fs-caption)' }}>
      <div className="text-3">从仓内面向车，单位 mm</div>
      {input(
        '肩台净宽',
        s.bay.shoulderGapMm ?? null,
        (v) => change({ ...s, bay: { ...s.bay, shoulderGapMm: v } }),
        1,
      )}
      <div className="text-3">
        量两侧固定内缘最小间距{s.bay.shoulderGapMm == null ? ' · 暂估 ' + shoulderGap(s) : ''}
      </div>
      {input('主板宽度', s.deck.widthMm, (v) => change({ ...s, deck: { ...s.deck, widthMm: v } }), 1)}
      {input('尾板原宽', t.widthMm, (v) => update({ widthMm: v }), 1)}
      {edit('notchMarginMm', '预留侧隙 / 侧')}
      {input('停车纵向误差 ±', s.vehicle.parkingToleranceMm, (v) =>
        change({ ...s, vehicle: { ...s.vehicle, parkingToleranceMm: v ?? 0 } }),
      )}
      <div className="flex gap-1">
        <Button size="small" block onClick={() => solve('square')}>
          反算直角
        </Button>
        <Button size="small" block onClick={() => solve('diagonal')}>
          反算斜切
        </Button>
      </div>
      {result?.error && (
        <div role="alert" style={{ color: P.interference }}>
          {result.error}
        </div>
      )}
      <div
        className="border border-default rounded-md p-2 space-y-1"
        style={{ background: 'var(--surface-2)' }}
      >
        <div className="font-medium text-1">
          {candidate ? (candidate.notchShape === 'square' ? '直角' : '斜切') + '建议 · 尚未应用' : '当前轮廓'}{' '}
          · 板尖 {Math.round(hi - lo)} mm
        </div>
        {!problem && <Outline gate={gate} />}
        {candidate && (
          <div>
            {result?.needed
              ? cutSides(candidate)
                  .map((a) => a.label + ' ' + a.w + ' × ' + a.d)
                  .join('　') + '（宽 × 深）'
              : '原板无需避让肩台'}
          </div>
        )}
        {metrics && (
          <div>
            搭接侧隙 {Number.isFinite(metrics.clearance) ? metrics.clearance.toFixed(1) : '未进入'} · 插入上限{' '}
            {Math.floor(metrics.maxInsertion)}
          </div>
        )}
        {problem && <div style={{ color: P.interference }}>{problem}</div>}
        {!!conflicts.length && (
          <div style={{ color: P.interference }}>
            侵入加强筋 Y {conflicts.map((r) => r.yCenterMm).join('、')}
          </div>
        )}
        {candidate && (
          <div className="flex gap-1">
            <Button size="small" block onClick={() => setPreview(null)}>
              取消
            </Button>
            <Button size="small" block type="primary" onClick={() => update(candidate)}>
              应用并复算
            </Button>
          </div>
        )}
      </div>
      <div className="text-3">
        全过程 · 肩台干涉 {shoulderHits.length} 项 · 其他{' '}
        {evaluation.fullProcess.allInterferences.length - shoulderHits.length} 项
      </div>
      <Segmented
        block
        size="small"
        aria-label="缺口形式"
        value={t.notchShape ?? 'none'}
        options={[
          { label: '原板', value: 'none' },
          { label: '直角', value: 'square' },
          { label: '斜切', value: 'diagonal' },
        ]}
        onChange={(v) => update({ notchShape: v as TailgateParams['notchShape'] })}
      />
      {t.notchShape && t.notchShape !== 'none' && (
        <>
          {edit('leftCutMm', '左缺口宽度')}
          {edit('leftDepthMm', '左缺口深度')}
          {edit('rightCutMm', '右缺口宽度')}
          {edit('rightDepthMm', '右缺口深度')}
        </>
      )}
      <div className="text-3">
        反算仅避让固定肩台。插入上限从固定前沿量至板尖中点，按搭接姿态计算。其余干涉和强度需另查。
      </div>
    </div>
  );
}
