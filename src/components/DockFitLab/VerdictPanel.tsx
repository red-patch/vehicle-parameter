// 右侧双结论面板：严格分列「最终搭接结论」与「全过程动态干涉」，使用 StatusDot 四态表达

import React from 'react';
import { Alert, Button, Collapse, Divider, Tag } from 'antd';
import StatusDot, { type StatusTone } from '../common/StatusDot';
import type { DockFitEvaluation, InterferenceEvent, VerdictStatus } from '../../utils/dockFit/types';

interface VerdictPanelProps {
  limits: React.ReactNode;
  evaluation: DockFitEvaluation;
  onInspect: () => void;
  onJumpToInterference: (event: InterferenceEvent) => void;
}

const STATUS_META: Record<VerdictStatus, { label: string; tone: StatusTone }> = {
  fail: { label: '不通过', tone: 'danger' },
  indeterminate: { label: '无法判断', tone: 'neutral' },
  pending_confirm: { label: '待确认', tone: 'warning' },
  pass: { label: '通过', tone: 'success' },
};

function Measurement({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-caption text-3">{label}</dt>
      <dd className="m-0 text-body text-1 font-semibold font-mono tabular-nums whitespace-nowrap">
        {children}
      </dd>
    </div>
  );
}

const VerdictPanel: React.FC<VerdictPanelProps> = ({
  evaluation,
  limits,
  onInspect,
  onJumpToInterference,
}) => {
  const { finalDocking, fullProcess } = evaluation;
  const overall = STATUS_META[evaluation.overallVerdict];
  const finalMeta = STATUS_META[finalDocking.status];
  const procMeta = STATUS_META[fullProcess.status];
  const { overlap, passability } = finalDocking;

  return (
    <div className="w-full flex-1 flex flex-col min-h-0">
      {/* 综合结论头部 */}
      <div className="p-3 border-b border-default space-y-2 shrink-0">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-1" style={{ fontSize: 'var(--fs-body)' }}>
            综合判定
          </span>
          <StatusDot tone={overall.tone}>
            <span className="font-semibold">{overall.label}</span>
          </StatusDot>
        </div>
        <div className="text-2 leading-snug" style={{ fontSize: 'var(--fs-caption)' }}>
          {evaluation.overallHeadline}
        </div>
        {(evaluation.estimatedFieldsCount > 0 || evaluation.unknownFieldsCount > 0) && (
          <Alert
            type="warning"
            showIcon
            title={
              <span style={{ fontSize: 'var(--fs-caption)' }}>
                含 {evaluation.estimatedFieldsCount} 项估算 / {evaluation.unknownFieldsCount} 项未知 ·
                不可签发实车通行
              </span>
            }
          />
        )}
      </div>

      {/* 可滚动双结论明细 */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
        {limits}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-1" style={{ fontSize: 'var(--fs-aux)' }}>
              1. 最终搭接结论
            </span>
            <StatusDot tone={finalMeta.tone}>{finalMeta.label}</StatusDot>
          </div>

          <dl className="grid grid-cols-2 gap-x-1.5 gap-y-2 p-2 rounded-md border border-default surface-layout">
            <Measurement label="纵向搭接">{Math.round(overlap.longitudinalOverlapMm)} mm</Measurement>
            <Measurement label="最窄通行宽">{Math.round(overlap.narrowestPassWidthMm)} mm</Measurement>
            <Measurement label="竖向净距">
              {overlap.verticalGapMm >= 900 ? '未覆盖' : `${overlap.verticalGapMm} mm`}
            </Measurement>
            <Measurement label="接缝台阶">{overlap.stepHeightMm} mm</Measurement>
            <Measurement label="最大坡度">{passability.maxAbsSlopePct}%</Measurement>
            <Measurement label="凸折角 / 上限">
              <span className="whitespace-normal">
                {passability.maxConvexCrestDeg}°&nbsp;/ {passability.allowableConvexCrestDeg}°
              </span>
            </Measurement>
          </dl>

          <Button block size="small" onClick={onInspect}>
            查看搭接截面
          </Button>
          {fullProcess.timeline.contactStopInfo && (
            <div
              className="text-2 px-2 py-1 rounded border border-default"
              style={{ background: 'var(--surface-1)', fontSize: 'var(--fs-caption)' }}
            >
              接触截停：{fullProcess.timeline.contactStopInfo.note}
            </div>
          )}

          <div className="space-y-1">
            {finalDocking.reasons.map((r, i) => (
              <div
                key={i}
                className="px-2 py-1.5 rounded border border-default space-y-0.5"
                style={{ background: 'var(--surface-1)', fontSize: 'var(--fs-caption)' }}
              >
                <StatusDot tone={STATUS_META[r.status].tone}>
                  <span className="font-medium">{r.title}</span>
                </StatusDot>
                <div className="text-2 pl-3">{r.detail}</div>
              </div>
            ))}
          </div>
        </section>

        <Divider className="my-2" />

        {/* 二、全过程动态干涉结论 */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-1" style={{ fontSize: 'var(--fs-aux)' }}>
              2. 全过程动态干涉
            </span>
            <StatusDot tone={procMeta.tone}>{procMeta.label}</StatusDot>
          </div>

          {fullProcess.firstInterference ? (
            <div
              className="p-2 rounded-md border border-danger space-y-1.5"
              style={{ background: 'var(--danger-weak)', fontSize: 'var(--fs-caption)' }}
            >
              <div className="font-semibold text-danger-text">
                首次干涉：{fullProcess.firstInterference.phaseLabel}（t=
                {fullProcess.firstInterference.tSec.toFixed(2)}s）
              </div>
              <div className="text-1">{fullProcess.firstInterference.reason}</div>
              <Button
                size="small"
                danger
                onClick={() => onJumpToInterference(fullProcess.firstInterference!)}
              >
                定位时刻与 Y={fullProcess.firstInterference.ySliceMm} 截面
              </Button>
            </div>
          ) : (
            <div
              className="text-2 px-2 py-1.5 rounded border border-default"
              style={{ background: 'var(--surface-1)', fontSize: 'var(--fs-caption)' }}
            >
              当前简化轨迹下未检出刚体干涉。
            </div>
          )}

          {evaluation.doorClearance?.applicable && (() => {
            const dc = evaluation.doorClearance;
            const tone: StatusTone =
              dc.status === 'safe' ? 'success' : dc.status === 'tight' ? 'warning' : 'danger';
            return (
              <div
                className="px-2 py-1.5 rounded border border-default space-y-0.5"
                style={{ background: 'var(--surface-1)', fontSize: 'var(--fs-caption)' }}
              >
                <div className="flex items-center justify-between">
                  <StatusDot tone={tone}>
                    <span className="font-medium">
                      对开门避让校核（{dc.timing === 'after_dock' ? '仓内后开' : '外部先开'} {dc.targetOpenAngleDeg}°）
                    </span>
                  </StatusDot>
                </div>
                <div className="text-2 pl-3 font-mono tabular-nums">
                  评估角 {dc.evaluatedPitchDeg.toFixed(1)}° · 门底净距 {dc.verticalClearanceMm} mm
                </div>
                <div className="text-3 pl-3">{dc.summary}</div>
              </div>
            );
          })()}

          {fullProcess.allInterferences.length > 1 && (
            <div className="space-y-1">
              {fullProcess.allInterferences.slice(0, 5).map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  className="w-full text-left px-2 py-1 rounded border border-default hover:border-danger transition-colors"
                  style={{ background: 'var(--surface-1)', fontSize: 'var(--fs-caption)' }}
                  onClick={() => onJumpToInterference(ev)}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-1 truncate">
                      {ev.phaseLabel} · {ev.partALabel}×{ev.partBLabel}
                    </span>
                    <Tag color="error" className="m-0 font-mono">
                      {ev.tSec.toFixed(2)}s
                    </Tag>
                  </div>
                </button>
              ))}
            </div>
          )}

          <div className="space-y-1">
            {fullProcess.reasons
              .filter((r) => r.category !== 'interference')
              .map((r, i) => (
                <div
                  key={i}
                  className="px-2 py-1 rounded border border-default"
                  style={{ background: 'var(--surface-1)', fontSize: 'var(--fs-caption)' }}
                >
                  <StatusDot tone={STATUS_META[r.status].tone}>{r.title}</StatusDot>
                  <div className="text-3 pl-3">{r.detail}</div>
                </div>
              ))}
          </div>
        </section>

        <Collapse
          size="small"
          items={[
            {
              key: 'uncovered',
              label: (
                <span style={{ fontSize: 'var(--fs-caption)' }}>
                  未覆盖检查项 ({evaluation.uncoveredChecks.length})
                </span>
              ),
              children: (
                <ul className="list-disc pl-4 space-y-1 text-3 m-0" style={{ fontSize: 'var(--fs-caption)' }}>
                  {evaluation.uncoveredChecks.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              ),
            },
          ]}
        />
      </div>
    </div>
  );
};

export default VerdictPanel;
