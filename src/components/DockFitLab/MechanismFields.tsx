import { InputNumber, Switch } from 'antd';
import { armAngle, liftFromAngle } from '../../utils/dockFit/linkage';
import type { DockFitScenario, TailgateParams } from '../../utils/dockFit/types';

export function MechanismFields({
  scenario,
  onChange,
}: {
  scenario: DockFitScenario;
  onChange: (update: (s: DockFitScenario) => DockFitScenario) => void;
}) {
  const t = scenario.tailgate;
  const update = (patch: Partial<TailgateParams>) =>
    onChange((s) => ({ ...s, tailgate: { ...s.tailgate, ...patch } }));
  const row = (
    label: string,
    value: number | null,
    min: number,
    max: number,
    set: (v: number) => void,
    deg = false,
  ) => (
    <label key={label} className="flex items-center justify-between gap-2">
      <span>
        {label} {deg ? '°' : 'mm'}
      </span>
      <InputNumber
        aria-label={label}
        size="small"
        style={{ width: 89 }}
        min={min}
        max={max}
        value={value}
        precision={deg ? 1 : 2}
        step={deg ? 0.5 : 10}
        onChange={(v) => {
          if (v != null) set(v);
        }}
      />
    </label>
  );
  const cantilever = t.kinematicsMode === 'cantilever_four_bar';
  return (
    <div className="space-y-2 text-2" style={{ fontSize: 'var(--fs-caption)' }}>
      {cantilever && (
        <>
          {row('举升臂长度', t.armLengthMm, 200, 2000, (v) => update({ armLengthMm: v }))}
          {row('安装铰点 X', t.lowerPivotOffsetXMm, 0, 2200, (v) => update({ lowerPivotOffsetXMm: v }))}
          {row('安装铰点 Z', t.lowerPivotOffsetZMm, -1500, 0, (v) => update({ lowerPivotOffsetZMm: v }))}
          {row(
            '工作摆角',
            t.liftOffsetMm === null ? null : armAngle(t, t.liftOffsetMm),
            -89,
            89,
            (v) => update({ liftOffsetMm: liftFromAngle(t, v) }),
            true,
          )}
          {t.stowMode === 'vertical_cantilever' && (
            <>
              {row('收纳角', t.stowedPitchDeg ?? -90, -90, -60, (v) => update({ stowedPitchDeg: v }), true)}
              {row('离框升降量', t.deployLiftMm ?? -160, -1000, 0, (v) => update({ deployLiftMm: v }))}
            </>
          )}
        </>
      )}
      {scenario.scenarioType === 'B_tailgate_on_deck' &&
        row('落板前预抬角', t.approachPitchDeg ?? -22, -60, 0, (v) => update({ approachPitchDeg: v }), true)}
      {scenario.scenarioType === 'B_tailgate_on_deck' && (
        <label className="flex items-center justify-between">
          接触主板时自动停板
          <Switch size="small" checked={!t.manualLanding} onChange={(on) => update({ manualLanding: !on })} />
        </label>
      )}
      {row('升降下限', t.minLiftOffsetMm, -1600, 0, (v) => update({ minLiftOffsetMm: v }))}
      {row('升降上限', t.maxLiftOffsetMm, 0, 400, (v) => update({ maxLiftOffsetMm: v }))}
      {row('工作倾角下限', t.minPitchDeg, -55, 0, (v) => update({ minPitchDeg: v }), true)}
      {row('工作倾角上限', t.maxPitchDeg, 0, 45, (v) => update({ maxPitchDeg: v }), true)}
      <p className="text-3">摆角与升降量联动。板尖抬起为负角，竖直收纳为 −90°。</p>
    </div>
  );
}
