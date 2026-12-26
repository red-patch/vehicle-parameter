// V1.5 反算停车位置与降板时机抽屉（非阻塞右抽屉，支持 Web Worker 进度/取消、临时预览与一键应用）

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Drawer,
  Empty,
  InputNumber,
  Progress,
  Space,
  Switch,
  Tag,
  Tooltip,
  message,
} from 'antd';
import { CopyOutlined, EyeOutlined, CheckOutlined, CloseCircleOutlined } from '@ant-design/icons';
import StatusDot from '../common/StatusDot';
import {
  createDefaultTimingSearchConfig,
  validateTimingSearch,
  type RangeSpec,
  type TimingCandidateInterval,
  type TimingSearchConfig,
  type TimingSearchProgress,
  type TimingSearchResult,
} from '../../utils/dockFit/timingSolver';
import type { DockFitScenario, InterferenceEvent } from '../../utils/dockFit/types';
import type {
  DockFitSearchWorkerRequest,
  DockFitSearchWorkerResponse,
} from '../../workers/dockFitSearch.worker';

export interface TimingPreviewOverride {
  label: string;
  parkingDistanceMm: number;
  lowerStartMm: number;
  lowerEndMm: number;
}

interface TimingSearchDrawerProps {
  /** 内嵌于右栏页签时不弹出 Drawer，彻底不遮挡画布 */
  inline?: boolean;
  open?: boolean;
  scenario: DockFitScenario;
  /** 基础几何签名：变化时自动失效旧搜索结论 */
  scenarioSignature: string;
  activePreviewId: string | null;
  onClose?: () => void;
  onPreview: (candidate: TimingCandidateInterval) => void;
  onApply: (candidate: TimingCandidateInterval) => void;
  onJumpToInterference: (ev: InterferenceEvent) => void;
}

const RangeRow: React.FC<{
  label: string;
  spec: RangeSpec;
  currentValue: number;
  onChange: (next: RangeSpec) => void;
}> = ({ label, spec, currentValue, onChange }) => (
  <div
    className="p-2 rounded-md border border-default space-y-1.5"
    style={{ background: 'var(--surface-1)', fontSize: 'var(--fs-caption)' }}
  >
    <div className="flex items-center justify-between gap-2">
      <span className="font-medium text-1">
        {label} <span className="text-3 font-mono">当前 {Math.round(currentValue)} mm</span>
      </span>
      <div className="flex items-center gap-1.5">
        <span className="text-3">锁定当前值</span>
        <Switch
          size="small"
          checked={spec.locked}
          onChange={(locked) =>
            onChange(
              locked
                ? { ...spec, locked: true, min: Math.round(currentValue), max: Math.round(currentValue) }
                : { ...spec, locked: false },
            )
          }
        />
      </div>
    </div>
    {!spec.locked && (
      <div className="grid grid-cols-3 gap-1.5">
        <label className="flex flex-col gap-0.5 text-3">
          <span>最小 (mm)</span>
          <InputNumber
            size="small"
            className="w-full"
            step={spec.step}
            value={spec.min}
            onChange={(v) => typeof v === 'number' && onChange({ ...spec, min: v })}
          />
        </label>
        <label className="flex flex-col gap-0.5 text-3">
          <span>最大 (mm)</span>
          <InputNumber
            size="small"
            className="w-full"
            step={spec.step}
            value={spec.max}
            onChange={(v) => typeof v === 'number' && onChange({ ...spec, max: v })}
          />
        </label>
        <label className="flex flex-col gap-0.5 text-3">
          <span>步长 (mm)</span>
          <InputNumber
            size="small"
            className="w-full"
            min={5}
            max={1000}
            step={25}
            value={spec.step}
            onChange={(v) => typeof v === 'number' && onChange({ ...spec, step: v })}
          />
        </label>
      </div>
    )}
  </div>
);

const TimingSearchDrawer: React.FC<TimingSearchDrawerProps> = ({
  inline = false,
  open = false,
  scenario,
  scenarioSignature,
  activePreviewId,
  onClose,
  onPreview,
  onApply,
  onJumpToInterference,
}) => {
  const [config, setConfig] = useState<TimingSearchConfig>(() =>
    createDefaultTimingSearchConfig(scenario),
  );
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<TimingSearchProgress | null>(null);
  const [resultState, setResultState] = useState<{
    signature: string;
    result: TimingSearchResult;
  } | null>(null);
  const [onlyFullPass, setOnlyFullPass] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const activeSigRef = useRef(scenarioSignature);

  useEffect(() => {
    activeSigRef.current = scenarioSignature;
  }, [scenarioSignature]);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  // 仅当当前签名与结果签名一致时展示结论（参数改动自动清空旧结论，避免 effect 同步 setState）
  const result = resultState?.signature === scenarioSignature ? resultState.result : null;
  const isStaleCleared = resultState !== null && resultState.signature !== scenarioSignature;

  const validation = useMemo(() => validateTimingSearch(scenario, config), [scenario, config]);

  const handleStart = () => {
    if (!validation.valid) return;
    if (!workerRef.current) {
      workerRef.current = new Worker(
        new URL('../../workers/dockFitSearch.worker.ts', import.meta.url),
        { type: 'module' },
      );
    }
    const worker = workerRef.current;
    const reqId = ++reqIdRef.current;
    const runSig = scenarioSignature;

    setRunning(true);
    setProgress({ phase: 'final_cache', done: 0, total: validation.pTicks.length, message: '准备搜索…' });

    worker.onmessage = (e: MessageEvent<DockFitSearchWorkerResponse>) => {
      const msg = e.data;
      if (msg.requestId !== reqId) return;
      if (msg.type === 'progress') {
        setProgress(msg.progress);
      } else if (msg.type === 'done') {
        setRunning(false);
        setProgress(null);
        setResultState({ signature: runSig, result: msg.result });
      } else if (msg.type === 'error') {
        setRunning(false);
        setProgress(null);
        message.error(`搜索失败：${msg.error}`);
      }
    };

    worker.postMessage({
      type: 'start',
      requestId: reqId,
      scenario,
      config,
    } satisfies DockFitSearchWorkerRequest);
  };

  const handleCancel = () => {
    if (workerRef.current && running) {
      workerRef.current.postMessage({
        type: 'cancel',
        requestId: reqIdRef.current,
      } satisfies DockFitSearchWorkerRequest);
    }
  };

  const handleCopyRow = async (c: TimingCandidateInterval) => {
    const lines = [
      `降板起点 X = ${c.lowerStartMm} mm`,
      `降板终点 X = ${c.lowerEndMm} mm`,
      `停车距离 X = ${c.representativeParkingMm} mm`,
      `# 采样可行段：${c.parkingMinMm}–${c.parkingMaxMm} mm（误差复核：${c.errorVerified ? '已通过 ±' + config.parkingToleranceMm + ' mm' : '仅名义位置'}）`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      message.success('已复制该组动作参数');
    } catch {
      message.warning('剪贴板不可用');
    }
  };

  const filterList = (list: TimingCandidateInterval[]) =>
    onlyFullPass ? list.filter((c) => c.fullPass) : list;

  const renderCandidate = (c: TimingCandidateInterval) => {
    const isPreviewing = activePreviewId === c.id;
    return (
      <div
        key={c.id}
        className="p-2.5 rounded-md border space-y-1.5 transition-colors"
        style={{
          borderColor: isPreviewing ? 'var(--brand)' : 'var(--border-default)',
          background: isPreviewing ? 'var(--brand-weak)' : 'var(--surface-1)',
          fontSize: 'var(--fs-caption)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="font-mono font-semibold text-1 tabular-nums">
            停车 {c.parkingMinMm === c.parkingMaxMm ? `${c.parkingMinMm}` : `${c.parkingMinMm}–${c.parkingMaxMm}`} mm
          </div>
          <div className="flex items-center gap-1">
            {c.isInPlaceLowering && <Tag color="processing" className="m-0">定点降板</Tag>}
            {c.errorVerified ? (
              <Tag color="success" className="m-0">覆盖 ±{config.parkingToleranceMm} mm</Tag>
            ) : (
              <Tag color="warning" className="m-0">仅名义位置</Tag>
            )}
          </div>
        </div>

        <div className="text-2 font-mono tabular-nums">
          降板起点 S={c.lowerStartMm} · 终点 E={c.lowerEndMm} · 样本 {c.samplePoints.length} 点
        </div>

        <div className="flex flex-wrap gap-3">
          <StatusDot tone={c.motionSlotPass ? 'success' : 'danger'}>入槽动作</StatusDot>
          <StatusDot tone={c.overlapPass ? 'success' : 'danger'}>板舌搭接</StatusDot>
          <StatusDot tone={c.passabilityPass ? 'success' : 'warning'}>地牛通行</StatusDot>
        </div>

        <div className="text-3 font-mono tabular-nums">
          搭接余量 {c.minOverlapMarginMm} mm · 槽后余量 {c.minSlotRemainingMm} mm · 后轮余量 {c.minWheelMarginMm} mm
        </div>

        {c.shortStrokeWarning && <div className="text-warning-text">{c.shortStrokeWarning}</div>}
        {c.errorFailure && (
          <div className="text-danger-text">
            误差失败点 X={c.errorFailure.actualParkingMm} mm：{c.errorFailure.reason}
          </div>
        )}

        <Space size={6} className="pt-0.5">
          <Button size="small" icon={<EyeOutlined />} onClick={() => onPreview(c)}>
            {isPreviewing ? '预览中' : '预览'}
          </Button>
          <Tooltip title="复制该组停车与降板标准参数">
            <Button size="small" icon={<CopyOutlined />} onClick={() => void handleCopyRow(c)}>
              复制
            </Button>
          </Tooltip>
          <Button size="small" type="primary" icon={<CheckOutlined />} onClick={() => onApply(c)}>
            应用
          </Button>
        </Space>
      </div>
    );
  };

  const errList = result ? filterList(result.errorVerifiedCandidates) : [];
  const nomList = result ? filterList(result.nominalOnlyCandidates) : [];

  const bodyContent = (
    <div className="space-y-3">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-1" style={{ fontSize: 'var(--fs-aux)' }}>
              搜索范围（S ≥ E ≥ P ≥ 0）
            </span>
            <Button
              size="small"
              type="link"
              onClick={() => setConfig(createDefaultTimingSearchConfig(scenario))}
            >
              重置默认
            </Button>
          </div>

          <RangeRow
            label="停车位置 P"
            spec={config.parking}
            currentValue={scenario.vehicle.parkingDistanceMm ?? 0}
            onChange={(parking) => setConfig((prev) => ({ ...prev, parking }))}
          />
          <RangeRow
            label="降板起点 S"
            spec={config.lowerStart}
            currentValue={scenario.tailgate.lowerStartMm ?? 3050}
            onChange={(lowerStart) => setConfig((prev) => ({ ...prev, lowerStart }))}
          />
          <RangeRow
            label="降板终点 E"
            spec={config.lowerEnd}
            currentValue={scenario.tailgate.lowerEndMm ?? 2000}
            onChange={(lowerEnd) => setConfig((prev) => ({ ...prev, lowerEnd }))}
          />

          <div className="flex items-center justify-between px-2 py-1.5 rounded-md border border-default" style={{ background: 'var(--surface-1)', fontSize: 'var(--fs-caption)' }}>
            <span className="text-1">纵向停车误差 δ（不重复扣减）</span>
            <InputNumber
              size="small"
              min={0}
              max={500}
              step={10}
              value={config.parkingToleranceMm}
              onChange={(v) =>
                typeof v === 'number' && setConfig((prev) => ({ ...prev, parkingToleranceMm: v }))
              }
            />
          </div>

          <div className="flex items-center justify-between text-2" style={{ fontSize: 'var(--fs-caption)' }}>
            <span>
              待复核组合：<strong className="font-mono text-1">{validation.candidateTripleCount}</strong> 组
            </span>
            <span className="text-3">均匀步长 + 端点 + 当前值</span>
          </div>

          {!validation.valid && (
            <Alert
              type="warning"
              showIcon
              title={
                <div className="space-y-0.5" style={{ fontSize: 'var(--fs-caption)' }}>
                  {validation.errors.map((err, i) => (
                    <div key={i}>{err}</div>
                  ))}
                </div>
              }
            />
          )}

          <div className="flex gap-2">
            <Button
              type="primary"
              className="flex-1"
              disabled={!validation.valid || running}
              loading={running}
              onClick={handleStart}
            >
              开始反算
            </Button>
            {running && (
              <Button icon={<CloseCircleOutlined />} danger onClick={handleCancel}>
                取消
              </Button>
            )}
          </div>

          {running && progress && (
            <div className="space-y-1">
              <Progress
                size="small"
                percent={progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0}
              />
              <div className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
                {progress.message}
              </div>
            </div>
          )}
        </div>

        {isStaleCleared && !running && (
          <Alert
            type="info"
            showIcon
            title={<span style={{ fontSize: 'var(--fs-caption)' }}>场景参数已变更，旧反算结论已自动清除，请重新运行。</span>}
          />
        )}

        {result && (
          <div className="space-y-2.5 pt-1 border-t border-default">
            <div className="flex items-center justify-between">
              <StatusDot
                tone={
                  result.status === 'cancelled'
                    ? 'neutral'
                    : result.status === 'budget_limited' || result.status === 'blocked'
                      ? 'warning'
                      : result.errorVerifiedCandidates.length > 0
                        ? 'success'
                        : 'danger'
                }
              >
                <span className="font-semibold" style={{ fontSize: 'var(--fs-aux)' }}>
                  {result.status === 'cancelled'
                    ? '已取消（结果未完成）'
                    : result.status === 'budget_limited'
                      ? '待确认（步数受限，未宣称无解）'
                      : result.status === 'blocked'
                        ? '已拦截（参数缺项或冲突）'
                        : `已完成 · ${result.elapsedMs} ms`}
                </span>
              </StatusDot>
              <div className="flex items-center gap-1.5" style={{ fontSize: 'var(--fs-caption)' }}>
                <span className="text-3">仅全通过</span>
                <Switch size="small" checked={onlyFullPass} onChange={setOnlyFullPass} />
              </div>
            </div>

            {(result.estimatedFieldsCount > 0 || result.unknownFieldsCount > 0) && (
              <div className="text-warning-text" style={{ fontSize: 'var(--fs-caption)' }}>
                含 {result.estimatedFieldsCount} 项估算 / {result.unknownFieldsCount} 项未知 · 几何候选不等于实车通过
              </div>
            )}

            {result.diagnostics.map((d, i) => (
              <Alert
                key={i}
                type="error"
                showIcon
                title={<span style={{ fontSize: 'var(--fs-caption)' }}>{d}</span>}
              />
            ))}

            {errList.length > 0 && (
              <div className="space-y-1.5">
                <div className="font-medium text-1" style={{ fontSize: 'var(--fs-caption)' }}>
                  覆盖停车误差 ±{result.config.parkingToleranceMm} mm（{errList.length} 段）
                </div>
                {errList.map(renderCandidate)}
              </div>
            )}

            {nomList.length > 0 && (
              <div className="space-y-1.5">
                <div className="font-medium text-2" style={{ fontSize: 'var(--fs-caption)' }}>
                  仅名义位置可行（{nomList.length} 段）
                </div>
                {nomList.map(renderCandidate)}
              </div>
            )}

            {errList.length === 0 && nomList.length === 0 && result.status === 'completed' && (
              <Empty
                description={`当前范围与步长下未找到命中组合（已复核 ${result.evaluatedTripleCount} 组）`}
              />
            )}

            {result.rejectedReasons.length > 0 && (
              <div
                className="p-2 rounded-md border border-default space-y-1"
                style={{ background: 'var(--surface-1)', fontSize: 'var(--fs-caption)' }}
              >
                <div className="font-medium text-2">主要淘汰原因</div>
                {result.rejectedReasons.slice(0, 4).map((r, i) => (
                  <div key={i} className="flex justify-between gap-2 text-3">
                    <span className="truncate" title={r.reason}>{r.reason}</span>
                    <span className="font-mono shrink-0">{r.count}</span>
                  </div>
                ))}
                {result.sampleInterference && (
                  <Button
                    size="small"
                    danger
                    onClick={() => onJumpToInterference(result.sampleInterference!)}
                  >
                    定位首个受限点（Y={result.sampleInterference.ySliceMm}）
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
  );

  if (inline) {
    return <div className="p-2.5 overflow-y-auto flex-1 min-h-0">{bodyContent}</div>;
  }

  return (
    <Drawer
      title="反算停车位置与降板时机（V1.5 · C 模式）"
      open={open}
      onClose={onClose}
      mask={false}
      size={420}
      placement="right"
    >
      {bodyContent}
    </Drawer>
  );
};

export default TimingSearchDrawer;
