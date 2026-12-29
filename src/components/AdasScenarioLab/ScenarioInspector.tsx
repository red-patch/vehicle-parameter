import React, { useState } from 'react';
import { Alert, Button, Input, InputNumber, Segmented, Select, Slider, Switch, Tag, message } from 'antd';
import { CheckOutlined, CodeOutlined, FormatPainterOutlined, ReloadOutlined, SlidersOutlined } from '@ant-design/icons';
import type { AdasSceneDocument, ThresholdLevel } from '../../types/adasScenario';
import {
  validateGeneratedSceneDsl,
  type DslValidationIssue,
} from '../../utils/adasScenario/aiClient';
import type {
  EvalDiagnostic,
  ParamValuesMap,
  ResolvedThresholdResult,
} from '../../utils/adasScenario/evaluator';
import type { ResolvedEgoVehicle } from '../../utils/adasScenario/vehicleAdapter';

export interface ScenarioInspectorProps {
  scene: AdasSceneDocument;
  paramValues: ParamValuesMap;
  onChangeParam: (key: string, value: number | boolean | string) => void;
  onResetParams: () => void;
  onApplyDslScene: (nextScene: AdasSceneDocument) => void;
  computedMetrics: Record<string, number | null>;
  thresholdResults: Record<string, ResolvedThresholdResult>;
  egoVehicle: ResolvedEgoVehicle;
  diagnostics: readonly EvalDiagnostic[];
  activeVariantTitle?: string;
  activeVariantSubtitle?: string;
  steps?: ReadonlyArray<{ id: string; title: string; narration: string; conditionTag?: string }>;
  activeStepIndex?: number;
  onSelectStep?: (index: number) => void;
}

function getLevelTagColor(level: ThresholdLevel): string {
  switch (level) {
    case 'pass':
      return 'success';
    case 'warn':
      return 'warning';
    case 'fail':
      return 'error';
  }
}

const ScenarioInspector: React.FC<ScenarioInspectorProps> = ({
  scene,
  paramValues,
  onChangeParam,
  onResetParams,
  onApplyDslScene,
  computedMetrics,
  thresholdResults,
  egoVehicle,
  diagnostics,
  activeVariantTitle,
  activeVariantSubtitle,
  steps = [],
  activeStepIndex = 0,
  onSelectStep,
}) => {
  const [activeTab, setActiveTab] = useState<'params' | 'dsl'>('params');
  const [dslText, setDslText] = useState<string>(() => JSON.stringify(scene, null, 2));
  const [lastSyncedSceneId, setLastSyncedSceneId] = useState<string>(scene.id);
  const [dslIssues, setDslIssues] = useState<DslValidationIssue[]>([]);

  // Sync DSL text when switching to another scene
  if (lastSyncedSceneId !== scene.id) {
    setLastSyncedSceneId(scene.id);
    setDslText(JSON.stringify(scene, null, 2));
    setDslIssues([]);
  }

  const params = scene.tunableParams ?? [];
  const metricDefs = scene.computedMetrics ?? [];
  const thresholds = Object.values(thresholdResults);

  const handleFormatDsl = () => {
    try {
      const parsed = JSON.parse(dslText);
      setDslText(JSON.stringify(parsed, null, 2));
      setDslIssues([]);
    } catch (err) {
      setDslIssues([
        {
          path: '$',
          message: `JSON 语法错误：${err instanceof Error ? err.message : String(err)}`,
        },
      ]);
    }
  };

  const handleApplyDsl = () => {
    const res = validateGeneratedSceneDsl(dslText, { allowPresetId: true });
    if (!res.ok) {
      setDslIssues(res.issues);
      return;
    }
    setDslIssues([]);
    setDslText(res.formattedJson);
    onApplyDslScene(res.scene);
    message.success('DSL 已校验并应用到画布');
  };

  return (
    <aside
      data-testid="scenario-inspector"
      data-lab-sidebar="inspector"
      className="w-[316px] shrink-0 h-full min-h-0 flex flex-col rounded-lg border border-default surface-card overflow-hidden"
    >
      <div className="px-3 py-2 border-b border-default flex items-center justify-between gap-2">
        <Segmented
          size="small"
          value={activeTab}
          onChange={(v) => {
            const next = v as 'params' | 'dsl';
            setActiveTab(next);
            if (next === 'dsl') {
              setDslText(JSON.stringify(scene, null, 2));
              setDslIssues([]);
            }
          }}
          options={[
            { label: '调参指标', value: 'params', icon: <SlidersOutlined /> },
            { label: 'DSL 代码', value: 'dsl', icon: <CodeOutlined /> },
          ]}
        />
        {activeTab === 'params' && params.length > 0 && (
          <Button
            size="small"
            type="text"
            icon={<ReloadOutlined />}
            onClick={onResetParams}
          >
            重置
          </Button>
        )}
      </div>

      {activeTab === 'dsl' ? (
        <div className="flex-1 min-h-0 flex flex-col p-3 gap-2 overflow-hidden">
          <div className="flex items-center justify-between gap-1.5 shrink-0">
            <Button size="small" icon={<FormatPainterOutlined />} onClick={handleFormatDsl}>
              格式化
            </Button>
            <Button size="small" type="primary" icon={<CheckOutlined />} onClick={handleApplyDsl}>
              校验并应用
            </Button>
          </div>

          {dslIssues.length > 0 && (
            <Alert
              type="error"
              showIcon
              message={`校验失败（${dslIssues.length} 处）`}
              description={
                <ul className="m-0 pl-4 space-y-0.5 text-caption max-h-[110px] overflow-y-auto">
                  {dslIssues.slice(0, 8).map((iss, idx) => (
                    <li key={`${iss.path}-${idx}`}>
                      <code className="font-mono">{iss.path}</code>: {iss.message}
                    </li>
                  ))}
                </ul>
              }
            />
          )}

          <Input.TextArea
            value={dslText}
            onChange={(e) => {
              setDslText(e.target.value);
              if (dslIssues.length > 0) setDslIssues([]);
            }}
            className="flex-1 font-mono text-caption resize-none"
            style={{ height: '100%' }}
            spellCheck={false}
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3.5">
          {/* Tunable Params */}
          {params.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <div className="text-caption font-medium text-3">场景调参</div>
              {params.map((p) => {
                const currentVal = paramValues[p.key] ?? p.value;
                if (p.type === 'number') {
                  const numVal = typeof currentVal === 'number' ? currentVal : Number(p.value);
                  return (
                    <div key={p.key} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-aux text-2">{p.label}</span>
                        <div className="flex items-center gap-1">
                          <InputNumber
                            size="small"
                            min={p.min}
                            max={p.max}
                            step={p.step ?? 0.1}
                            value={numVal}
                            onChange={(v) => {
                              if (typeof v === 'number' && Number.isFinite(v)) {
                                onChangeParam(p.key, v);
                              }
                            }}
                            className="w-[74px]"
                          />
                          {p.unit && <span className="text-caption text-3">{p.unit}</span>}
                        </div>
                      </div>
                      {p.min !== undefined && p.max !== undefined && (
                        <Slider
                          min={p.min}
                          max={p.max}
                          step={p.step ?? 0.1}
                          value={numVal}
                          onChange={(v) => onChangeParam(p.key, v)}
                          className="my-0.5"
                        />
                      )}
                    </div>
                  );
                }
                if (p.type === 'boolean') {
                  return (
                    <div key={p.key} className="flex items-center justify-between gap-2">
                      <span className="text-aux text-2">{p.label}</span>
                      <Switch
                        size="small"
                        checked={Boolean(currentVal)}
                        onChange={(checked) => onChangeParam(p.key, checked)}
                      />
                    </div>
                  );
                }
                return (
                  <div key={p.key} className="flex flex-col gap-1">
                    <span className="text-aux text-2">{p.label}</span>
                    <Select
                      size="small"
                      value={String(currentVal)}
                      options={p.options ?? []}
                      onChange={(v) => onChangeParam(p.key, v)}
                    />
                  </div>
                );
              })}
            </section>
          )}

          {/* Computed Metrics & Threshold Results */}
          {(metricDefs.length > 0 || thresholds.length > 0) && (
            <section className="flex flex-col gap-2 pt-2 border-t border-default">
              <div className="text-caption font-medium text-3">几何指标与达标红线</div>
              {metricDefs.map((m) => {
                const val = computedMetrics[m.key];
                return (
                  <div
                    key={m.key}
                    className="px-2.5 py-1.5 rounded surface-inset flex items-center justify-between gap-2"
                  >
                    <span className="text-aux text-2 truncate">{m.label}</span>
                    <span className="text-body font-mono tabular-nums font-semibold text-1 shrink-0">
                      {val === null || val === undefined ? 'N/A' : `${val.toFixed(2)} ${m.unit}`}
                    </span>
                  </div>
                );
              })}
              {thresholds.map((th) => (
                <div
                  key={th.groupId}
                  className="p-2 rounded border border-default surface-layout flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-aux font-medium text-1 truncate">{th.label}</span>
                    <Tag color={getLevelTagColor(th.level)} className="m-0 shrink-0">
                      {th.score} 分
                    </Tag>
                  </div>
                  <span className="text-caption text-2">{th.text}</span>
                </div>
              ))}
            </section>
          )}

          {/* Active Vehicle Dimensions */}
          <section className="flex flex-col gap-1.5 pt-2 border-t border-default">
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption font-medium text-3">当前绑定车型尺寸</span>
              {egoVehicle.hasWarning && (
                <Tag color="warning" className="m-0">
                  尺寸已回退
                </Tag>
              )}
            </div>
            <div className="p-2.5 rounded surface-inset text-caption text-2 flex flex-col gap-1">
              <div className="font-medium text-1 truncate">{egoVehicle.name}</div>
              <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono tabular-nums">
                <span>车长 {egoVehicle.lengthM.toFixed(2)}m</span>
                <span>车宽 {egoVehicle.widthM.toFixed(2)}m</span>
                <span>轴距 {egoVehicle.wheelbaseM.toFixed(2)}m</span>
                <span>前/后悬 {egoVehicle.frontOverhangM.toFixed(2)}/{egoVehicle.rearOverhangM.toFixed(2)}m</span>
              </div>
            </div>
            {egoVehicle.diagnostics.map((d, idx) => (
              <Alert key={`vdiag-${idx}`} type="warning" showIcon title={d.message} />
            ))}
          </section>

          {/* Scene Overview & ODD Conditions */}
          <section className="flex flex-col gap-1.5 pt-2 border-t border-default">
            <div className="text-caption font-medium text-3">场景说明与 ODD 标签</div>
            <div className="p-2.5 rounded surface-inset flex flex-col gap-2">
              {activeVariantTitle && (
                <div className="text-aux font-semibold text-1">{activeVariantTitle}</div>
              )}
              <p className="m-0 text-caption text-2 leading-relaxed">
                {activeVariantSubtitle || scene.summary}
              </p>
              {scene.oddTags.length > 0 && (
                <div className="flex items-center gap-1 flex-wrap">
                  {scene.oddTags.map((tag) => (
                    <Tag key={tag} className="m-0">
                      {tag}
                    </Tag>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Interactive Step Breakdown */}
          {steps.length > 0 && (
            <section className="flex flex-col gap-1.5 pt-2 border-t border-default">
              <div className="text-caption font-medium text-3">
                场景步骤拆解（{steps.length} 步）
              </div>
              <div className="flex flex-col gap-1.5">
                {steps.map((step, idx) => {
                  const isCurrent = idx === activeStepIndex;
                  return (
                    <button
                      key={step.id}
                      type="button"
                      onClick={() => onSelectStep?.(idx)}
                      className={`w-full text-left p-2 rounded border transition-colors cursor-pointer ${
                        isCurrent
                          ? 'border-brand bg-brand-weak'
                          : 'border-default surface-layout hover:bg-surface-hover'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-caption font-semibold text-1 truncate">
                          {idx + 1}. {step.title}
                        </span>
                        {step.conditionTag && (
                          <Tag color={isCurrent ? 'blue' : undefined} className="m-0 shrink-0">
                            {step.conditionTag}
                          </Tag>
                        )}
                      </div>
                      <div className="mt-0.5 text-caption text-2 leading-snug">
                        {step.narration}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Evaluator Diagnostics */}
          {diagnostics.length > 0 && (
            <section className="flex flex-col gap-1.5 pt-2 border-t border-default">
              <div className="text-caption font-medium text-warning-text">
                求值诊断（{diagnostics.length}）
              </div>
              {diagnostics.map((d, idx) => (
                <Alert key={`ediag-${idx}`} type="warning" showIcon title={d.message} />
              ))}
            </section>
          )}
        </div>
      )}
    </aside>
  );
};

export default ScenarioInspector;
