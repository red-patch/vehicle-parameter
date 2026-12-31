import React, { useState } from 'react';
import {
  Button,
  Checkbox,
  Collapse,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Tag,
  message,
} from 'antd';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  DeleteOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import {
  nodeDisplayName,
  v5FindById,
  v5Uid,
  V5_BASIS_OPTIONS,
  V5_BODY_OPTIONS,
  V5_LEVELS,
  V5_RETURN_MODES,
  V5_STATUSES,
  V5_TIME_TYPES,
} from '../../utils/urbanDelivery/catalog';
import {
  canDeleteSegment,
  deleteSegmentWithPolicy,
  parseMixToFleetGroupsV5,
} from '../../utils/urbanDelivery/migration';
import { resolveVehicleSpec } from '../../utils/urbanDelivery/svgRender';
import { hhmmToMin } from '../../utils/urbanDelivery/time';
import type {
  EvidenceLevel,
  ExtraMetricDef,
  FleetGroupV5,
  RobovanStatus,
  RouteSegment,
  TimeBlock,
  TimeBlockType,
  UrbanDeliveryCatalog,
  UrbanDeliveryScenario,
  VehicleConfigV5,
} from '../../utils/urbanDelivery/types';
import { validateFleetGroupsV5 } from '../../utils/urbanDelivery/validation';
import { FleetVisual } from './ScenarioVisualParts';

export interface WorkspaceModuleProps {
  scenario: UrbanDeliveryScenario;
  catalog: UrbanDeliveryCatalog;
  extra: ExtraMetricDef[];
  onChangeScenario: (updater: (prev: UrbanDeliveryScenario) => UrbanDeliveryScenario) => void;
  onChangeCatalog: (updater: (prev: UrbanDeliveryCatalog) => UrbanDeliveryCatalog) => void;
}

export const RouteModule: React.FC<WorkspaceModuleProps> = ({
  scenario,
  catalog,
  onChangeScenario,
}) => {
  const [deleteTarget, setDeleteTarget] = useState<{ segId: string; count: number } | null>(null);
  const segs = scenario.segments || [];

  const addSegment = () => {
    const newSeg: RouteSegment = {
      id: v5Uid('seg'),
      fromNodeId: 'node_rdc',
      fromCustomName: '',
      toNodeId: 'node_front_wh',
      toCustomName: '',
      mode: 'direct',
      count: null,
      countText: '',
      returnMode: 'unknown',
      dockFrom: '',
      dockTo: '',
      humanVehicleText: '',
      robovanStatus: '待评估',
      robovanTitle: '',
      robovanDetail: '',
    };
    onChangeScenario((prev) => ({ ...prev, segments: [...(prev.segments || []), newSeg] }));
  };

  const moveSegment = (idx: number, dir: -1 | 1) => {
    onChangeScenario((prev) => {
      const list = [...(prev.segments || [])];
      const next = idx + dir;
      if (next < 0 || next >= list.length) return prev;
      [list[idx], list[next]] = [list[next], list[idx]];
      return { ...prev, segments: list };
    });
  };

  const requestDelete = (segId: string) => {
    const check = canDeleteSegment(scenario, segId);
    if (check.canDelete) {
      onChangeScenario((prev) => {
        const cloned = structuredClone(prev);
        deleteSegmentWithPolicy(cloned, segId, 'unlink', catalog);
        return cloned;
      });
      return;
    }
    setDeleteTarget({ segId, count: check.refs.length });
  };

  const confirmDelete = (policy: 'unlink' | 'cascade') => {
    if (!deleteTarget) return;
    const { segId } = deleteTarget;
    onChangeScenario((prev) => {
      const cloned = structuredClone(prev);
      deleteSegmentWithPolicy(cloned, segId, policy, catalog);
      return cloned;
    });
    setDeleteTarget(null);
  };

  const updateSeg = <K extends keyof RouteSegment>(idx: number, field: K, val: RouteSegment[K]) => {
    onChangeScenario((prev) => {
      const list = [...(prev.segments || [])];
      const cur = list[idx];
      if (!cur) return prev;
      const updated: RouteSegment = { ...cur, [field]: val };
      if (field === 'fromNodeId' && val) updated.fromCustomName = '';
      if (field === 'toNodeId' && val) updated.toCustomName = '';
      list[idx] = updated;
      return { ...prev, segments: list };
    });
  };

  const nodeOptions = [
    { value: '', label: '自定义 / 未指定' },
    ...catalog.nodes.map((n) => ({ value: n.id, label: n.name })),
  ];

  return (
    <div className="ud-ws-module-card">
      <div className="ud-between">
        <div>
          <div className="text-title font-semibold text-1">01 运输链路</div>
          <div className="ud-muted">调整顺序不改变稳定路段编号，删除已引用路段会提示处理用车组关联</div>
        </div>
        <Button icon={<PlusOutlined />} onClick={addSegment}>
          添加路段
        </Button>
      </div>

      {segs.length === 0 ? (
        <Empty description="暂无路段，点击「添加路段」开始配置" />
      ) : (
        segs.map((seg, i) => {
          const fromLabel = nodeDisplayName(seg.fromNodeId, seg.fromCustomName, catalog) || '未指定起点';
          const toLabel = nodeDisplayName(seg.toNodeId, seg.toCustomName, catalog) || '未指定终点';
          return (
            <div key={seg.id} className="ud-ws-item">
              <div className="ud-between">
                <span className="font-semibold text-1 text-aux">
                  路段 {i + 1} · {fromLabel} → {toLabel}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    size="small"
                    icon={<ArrowUpOutlined />}
                    disabled={i === 0}
                    onClick={() => moveSegment(i, -1)}
                    aria-label="上移"
                  />
                  <Button
                    size="small"
                    icon={<ArrowDownOutlined />}
                    disabled={i === segs.length - 1}
                    onClick={() => moveSegment(i, 1)}
                    aria-label="下移"
                  />
                  <Button
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => requestDelete(seg.id)}
                  >
                    删除
                  </Button>
                </div>
              </div>

              <div className="ud-form-grid-2">
                <label className="ud-field-label">
                  起点节点类型
                  <Select
                    value={seg.fromNodeId}
                    options={nodeOptions}
                    onChange={(v) => updateSeg(i, 'fromNodeId', v)}
                  />
                </label>
                <label className="ud-field-label">
                  终点节点类型
                  <Select
                    value={seg.toNodeId}
                    options={nodeOptions}
                    onChange={(v) => updateSeg(i, 'toNodeId', v)}
                  />
                </label>
                <label className="ud-field-label">
                  起点自定义名（可选）
                  <Input
                    value={seg.fromCustomName}
                    placeholder="留空使用标准名"
                    onChange={(e) => updateSeg(i, 'fromCustomName', e.target.value)}
                  />
                </label>
                <label className="ud-field-label">
                  终点自定义名（可选）
                  <Input
                    value={seg.toCustomName}
                    placeholder="留空使用标准名"
                    onChange={(e) => updateSeg(i, 'toCustomName', e.target.value)}
                  />
                </label>
              </div>

              <div className="ud-form-grid-4">
                <label className="ud-field-label">
                  模式
                  <Select
                    value={seg.mode}
                    options={catalog.routeModes.map((m) => ({ value: m.id, label: m.name }))}
                    onChange={(v) => updateSeg(i, 'mode', v)}
                  />
                </label>
                <label className="ud-field-label">
                  点数（可留空）
                  <InputNumber
                    className="w-full"
                    min={0}
                    step={1}
                    value={seg.count}
                    placeholder="待采集"
                    onChange={(v) => updateSeg(i, 'count', typeof v === 'number' ? v : null)}
                  />
                </label>
                <label className="ud-field-label">
                  返程
                  <Select
                    value={seg.returnMode}
                    options={V5_RETURN_MODES.map((m) => ({ value: m.id, label: m.name }))}
                    onChange={(v) => updateSeg(i, 'returnMode', v)}
                  />
                </label>
                <label className="ud-field-label">
                  无人车切入
                  <Select
                    value={seg.robovanStatus}
                    options={V5_STATUSES.map((st) => ({ value: st, label: st }))}
                    onChange={(v) => updateSeg(i, 'robovanStatus', v as RobovanStatus)}
                  />
                </label>
              </div>

              <div className="ud-form-grid-2">
                <label className="ud-field-label">
                  起点场地落差
                  <Input
                    value={seg.dockFrom}
                    placeholder="如 高标月台 1.2m"
                    onChange={(e) => updateSeg(i, 'dockFrom', e.target.value)}
                  />
                </label>
                <label className="ud-field-label">
                  终点场地落差
                  <Input
                    value={seg.dockTo}
                    placeholder="如 临街平地 0m"
                    onChange={(e) => updateSeg(i, 'dockTo', e.target.value)}
                  />
                </label>
                <label className="ud-field-label">
                  候选无人车方案
                  <Input
                    value={seg.robovanTitle}
                    placeholder="可选"
                    onChange={(e) => updateSeg(i, 'robovanTitle', e.target.value)}
                  />
                </label>
                <label className="ud-field-label">
                  现用运力文本（可选）
                  <Input
                    value={seg.humanVehicleText}
                    placeholder="可选"
                    onChange={(e) => updateSeg(i, 'humanVehicleText', e.target.value)}
                  />
                </label>
              </div>
              <label className="ud-field-label">
                判断依据
                <Input.TextArea
                  rows={2}
                  value={seg.robovanDetail}
                  placeholder="可选"
                  onChange={(e) => updateSeg(i, 'robovanDetail', e.target.value)}
                />
              </label>
            </div>
          );
        })
      )}

      <Modal
        open={Boolean(deleteTarget)}
        title="该路段已被用车组引用"
        destroyOnHidden
        footer={[
          <Button key="cancel" onClick={() => setDeleteTarget(null)}>
            取消
          </Button>,
          <Button key="unlink" onClick={() => confirmDelete('unlink')}>
            解绑后删除路段
          </Button>,
          <Button key="cascade" danger onClick={() => confirmDelete('cascade')}>
            一并删除关联用车组
          </Button>,
        ]}
        onCancel={() => setDeleteTarget(null)}
      >
        <p className="text-2 text-body">
          共有 {deleteTarget?.count ?? 0} 个用车组绑定了此路段，请选择关联处理方式。
        </p>
      </Modal>
    </div>
  );
};

export const FleetModule: React.FC<WorkspaceModuleProps> = ({
  scenario,
  catalog,
  onChangeScenario,
}) => {
  const [customPartDrafts, setCustomPartDrafts] = useState<Record<string, string>>({});
  const [candidateGroups, setCandidateGroups] = useState<FleetGroupV5[] | null>(null);

  const groups = scenario.fleetGroupsV5 || [];
  const validation = validateFleetGroupsV5(groups);

  const segOptions = [
    { value: '', label: '整场景通用' },
    ...(scenario.segments || []).map((seg, i) => ({
      value: seg.id,
      label: `路段${i + 1}: ${nodeDisplayName(seg.fromNodeId, seg.fromCustomName, catalog)}→${nodeDisplayName(seg.toNodeId, seg.toCustomName, catalog)}`,
    })),
  ];

  const tplOptions = [
    { value: '', label: '自定义 / 未知车型' },
    ...catalog.vehicles.map((v) => ({ value: v.id, label: v.name })),
  ];

  const addGroup = () => {
    const newGroup: FleetGroupV5 = {
      id: v5Uid('fg'),
      segmentId: scenario.segments?.[0]?.id || '',
      purpose: '',
      role: '',
      basis: '趟次',
      pct: null,
      vehicles: [
        {
          id: v5Uid('veh'),
          templateId: 'veh_light_42',
          customName: '',
          bodyOverride: '',
          lengthM: 4.2,
          lengthType: '标称规格',
          parts: [],
          customParts: [],
        },
      ],
      rawNote: '',
    };
    onChangeScenario((prev) => ({
      ...prev,
      fleetGroupsV5: [...(prev.fleetGroupsV5 || []), newGroup],
    }));
  };

  const removeGroup = (gi: number) => {
    onChangeScenario((prev) => ({
      ...prev,
      fleetGroupsV5: (prev.fleetGroupsV5 || []).filter((_, i) => i !== gi),
    }));
  };

  const updateGroup = <K extends keyof FleetGroupV5>(gi: number, field: K, val: FleetGroupV5[K]) => {
    onChangeScenario((prev) => {
      const next = [...(prev.fleetGroupsV5 || [])];
      if (!next[gi]) return prev;
      next[gi] = { ...next[gi], [field]: val };
      return { ...prev, fleetGroupsV5: next };
    });
  };

  const addVehicle = (gi: number) => {
    onChangeScenario((prev) => {
      const next = [...(prev.fleetGroupsV5 || [])];
      const g = next[gi];
      if (!g) return prev;
      const veh: VehicleConfigV5 = {
        id: v5Uid('veh'),
        templateId: 'veh_van_mid',
        customName: '',
        bodyOverride: '',
        lengthM: null,
        lengthType: '',
        parts: [],
        customParts: [],
      };
      next[gi] = { ...g, vehicles: [...g.vehicles, veh] };
      return { ...prev, fleetGroupsV5: next };
    });
  };

  const removeVehicle = (gi: number, vi: number) => {
    onChangeScenario((prev) => {
      const next = [...(prev.fleetGroupsV5 || [])];
      const g = next[gi];
      if (!g) return prev;
      next[gi] = { ...g, vehicles: g.vehicles.filter((_, i) => i !== vi) };
      return { ...prev, fleetGroupsV5: next };
    });
  };

  const updateVehicle = (gi: number, vi: number, patch: Partial<VehicleConfigV5>) => {
    onChangeScenario((prev) => {
      const next = [...(prev.fleetGroupsV5 || [])];
      const g = next[gi];
      if (!g || !g.vehicles[vi]) return prev;
      const vehs = [...g.vehicles];
      vehs[vi] = { ...vehs[vi], ...patch };
      next[gi] = { ...g, vehicles: vehs };
      return { ...prev, fleetGroupsV5: next };
    });
  };

  const handleSelectTemplate = (gi: number, vi: number, templateId: string) => {
    const tpl = v5FindById(catalog.vehicles, templateId);
    const cur = groups[gi]?.vehicles[vi];
    if (!cur) return;
    if (tpl) {
      updateVehicle(gi, vi, {
        templateId,
        customName: '',
        bodyOverride: '',
        lengthM: typeof tpl.lengthM === 'number' ? tpl.lengthM : null,
        lengthType: tpl.lengthType || '',
        parts: cur.parts.length ? cur.parts : [...tpl.defaultParts],
      });
    } else {
      updateVehicle(gi, vi, { templateId });
    }
  };

  const togglePart = (gi: number, vi: number, partId: string, checked: boolean) => {
    const cur = groups[gi]?.vehicles[vi];
    if (!cur) return;
    const set = new Set(cur.parts || []);
    if (checked) set.add(partId);
    else set.delete(partId);
    updateVehicle(gi, vi, { parts: [...set] });
  };

  const addCustomPart = (gi: number, vi: number, key: string) => {
    const val = (customPartDrafts[key] || '').trim();
    if (!val) return;
    const cur = groups[gi]?.vehicles[vi];
    if (!cur) return;
    if (!cur.customParts.includes(val)) {
      updateVehicle(gi, vi, { customParts: [...cur.customParts, val] });
    }
    setCustomPartDrafts((prev) => ({ ...prev, [key]: '' }));
  };

  const proposeFromMix = () => {
    const text = (scenario.mix || '').trim();
    if (!text) {
      void message.info('请先填写兼容备注（mix）');
      return;
    }
    const parsed = parseMixToFleetGroupsV5(text, catalog);
    if (!parsed.length) {
      void message.warning('未能从文本中识别出候选用车组');
      return;
    }
    setCandidateGroups(parsed);
  };

  return (
    <div className="ud-ws-module-card">
      <div className="ud-between">
        <div>
          <div className="text-title font-semibold text-1">02 车型与运力</div>
          <div className="ud-muted">结构化配置为唯一事实源；不同口径分别统计，缺失占比不补零不拆分</div>
        </div>
        <Button icon={<PlusOutlined />} onClick={addGroup}>
          添加用车组
        </Button>
      </div>

      {(validation.errors.length > 0 || validation.warnings.length > 0) && (
        <div
          className={`px-3 py-2 rounded border text-aux ${
            validation.errors.length
              ? 'border-danger bg-danger-weak text-danger-text'
              : 'border-warning bg-warning-weak text-warning-text'
          }`}
        >
          {[...validation.errors, ...validation.warnings].join('；')}
        </div>
      )}

      {groups.length === 0 ? (
        <Empty description="暂无用车组，点击「添加用车组」开始配置" />
      ) : (
        groups.map((g, gi) => (
          <div key={g.id} className="ud-ws-item">
            <div className="ud-between">
              <span className="font-semibold text-1 text-aux">
                用车组 {gi + 1}
                {g.vehicles.length > 1 ? '（组合）' : ''}
              </span>
              <div className="flex items-center gap-1">
                <Button size="small" icon={<PlusOutlined />} onClick={() => addVehicle(gi)}>
                  添加车辆
                </Button>
                <Button size="small" danger onClick={() => removeGroup(gi)}>
                  删除组
                </Button>
              </div>
            </div>

            <div className="ud-form-grid-4">
              <label className="ud-field-label">
                所属路段
                <Select
                  value={g.segmentId}
                  options={segOptions}
                  onChange={(v) => updateGroup(gi, 'segmentId', v)}
                />
              </label>
              <label className="ud-field-label">
                适用条件 / 用途
                <Input
                  value={g.purpose}
                  placeholder="如 社区店/夜间窄巷"
                  onChange={(e) => updateGroup(gi, 'purpose', e.target.value)}
                />
              </label>
              <label className="ud-field-label">
                组占比 (%)
                <InputNumber
                  className="w-full"
                  min={0}
                  max={100}
                  value={g.pct}
                  placeholder="留空"
                  onChange={(v) => updateGroup(gi, 'pct', typeof v === 'number' ? v : null)}
                />
              </label>
              <label className="ud-field-label">
                统计口径
                <Select
                  value={g.basis}
                  options={V5_BASIS_OPTIONS.map((b) => ({ value: b, label: b || '未注明口径' }))}
                  onChange={(v) => updateGroup(gi, 'basis', v)}
                />
              </label>
            </div>

            <div className="flex flex-col gap-2">
              {g.vehicles.map((v, vi) => {
                const draftKey = `${g.id}-${v.id}`;
                const spec = resolveVehicleSpec(v, catalog);
                return (
                  <div key={v.id} className="ud-ws-veh">
                    <div className="ud-between">
                      <span className="font-medium text-1 text-caption">
                        车辆 {vi + 1} · {spec.label}
                      </span>
                      <Button
                        size="small"
                        type="text"
                        danger
                        onClick={() => removeVehicle(gi, vi)}
                      >
                        移除
                      </Button>
                    </div>
                    <div className="ud-form-grid-4">
                      <label className="ud-field-label">
                        车型模板
                        <Select
                          value={v.templateId}
                          options={tplOptions}
                          onChange={(val) => handleSelectTemplate(gi, vi, val)}
                        />
                      </label>
                      <label className="ud-field-label">
                        自定义名称
                        <Input
                          value={v.customName}
                          placeholder="覆盖显示名"
                          onChange={(e) => updateVehicle(gi, vi, { customName: e.target.value })}
                        />
                      </label>
                      <label className="ud-field-label">
                        标称长度 (m)
                        <InputNumber
                          className="w-full"
                          min={0}
                          step={0.1}
                          value={v.lengthM}
                          placeholder="可选"
                          onChange={(val) =>
                            updateVehicle(gi, vi, {
                              lengthM: typeof val === 'number' ? val : null,
                              lengthType:
                                typeof val === 'number' && !v.lengthType ? '标称规格' : v.lengthType,
                            })
                          }
                        />
                      </label>
                      <label className="ud-field-label">
                        车身覆盖
                        <Select
                          value={v.bodyOverride}
                          options={V5_BODY_OPTIONS.map((b) => ({
                            value: b,
                            label: b || '跟随模板',
                          }))}
                          onChange={(val) => updateVehicle(gi, vi, { bodyOverride: val })}
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {catalog.parts.map((p) => (
                        <Checkbox
                          key={p.id}
                          checked={(v.parts || []).includes(p.id)}
                          onChange={(e) => togglePart(gi, vi, p.id, e.target.checked)}
                        >
                          <span className="text-caption">{p.name}</span>
                        </Checkbox>
                      ))}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {(v.customParts || []).map((cp, ci) => (
                        <Tag
                          key={`${cp}-${ci}`}
                          closable
                          onClose={() =>
                            updateVehicle(gi, vi, {
                              customParts: v.customParts.filter((_, idx) => idx !== ci),
                            })
                          }
                        >
                          {cp}
                        </Tag>
                      ))}
                      <Input
                        value={customPartDrafts[draftKey] || ''}
                        onChange={(e) =>
                          setCustomPartDrafts((prev) => ({ ...prev, [draftKey]: e.target.value }))
                        }
                        onPressEnter={() => addCustomPart(gi, vi, draftKey)}
                        placeholder="补充自定义部件"
                        style={{ width: 170 }}
                      />
                      <Button size="small" onClick={() => addCustomPart(gi, vi, draftKey)}>
                        添加
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))
      )}

      <Collapse
        items={[
          {
            key: 'mix',
            label: '兼容备注与文本生成候选（修改备注不会覆写上方配置）',
            children: (
              <div className="flex flex-col gap-2">
                <Input.TextArea
                  rows={3}
                  value={scenario.mix}
                  onChange={(e) =>
                    onChangeScenario((prev) => ({ ...prev, mix: e.target.value }))
                  }
                  placeholder="例如：社区店主要使用4米2尾板厢货，占趟次六成。大卖场整托用7米6双温冷藏尾板车，占趟次四成。"
                />
                <div className="flex items-center gap-2 flex-wrap">
                  <Button onClick={proposeFromMix}>按文本生成候选</Button>
                  <span className="ud-muted">生成后需二次确认才会替换当前结构化用车组</span>
                </div>
              </div>
            ),
          },
        ]}
      />

      <Modal
        open={Boolean(candidateGroups)}
        title="确认用文本候选替换当前用车组"
        destroyOnHidden
        okText="确认替换"
        cancelText="取消"
        onCancel={() => setCandidateGroups(null)}
        onOk={() => {
          if (candidateGroups) {
            onChangeScenario((prev) => ({ ...prev, fleetGroupsV5: candidateGroups }));
            void message.success('已替换为候选用车组，点击「保存到草稿」后持久化');
          }
          setCandidateGroups(null);
        }}
      >
        <p className="ud-sub mb-2">
          以下为本地规则解析出的候选项。确认前原结构化配置不会被修改。
        </p>
        {candidateGroups && (
          <FleetVisual
            scenario={{ ...scenario, fleetGroupsV5: candidateGroups }}
            catalog={catalog}
            compact={false}
          />
        )}
      </Modal>
    </div>
  );
};

export const OperationsModule: React.FC<WorkspaceModuleProps> = ({
  scenario,
  catalog,
  onChangeScenario,
  onChangeCatalog,
}) => {
  const [cargoInput, setCargoInput] = useState('');
  const [pkgInput, setPkgInput] = useState('');
  const [toolInput, setToolInput] = useState('');
  const [newStdPkg, setNewStdPkg] = useState('');

  const ops = scenario.operations;

  const toggleOp = (
    key: 'cargoTypeIds' | 'packageIds' | 'handlingToolIds',
    id: string,
    checked: boolean,
  ) => {
    onChangeScenario((prev) => {
      const set = new Set(prev.operations[key] || []);
      if (checked) set.add(id);
      else set.delete(id);
      return { ...prev, operations: { ...prev.operations, [key]: [...set] } };
    });
  };

  const addCustom = (
    key: 'customCargoTypes' | 'customPackages' | 'customHandlingTools',
    raw: string,
    clear: () => void,
  ) => {
    const items = raw
      .split(/[,，]/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (!items.length) return;
    onChangeScenario((prev) => {
      const next = [...(prev.operations[key] || [])];
      for (const item of items) {
        if (!next.includes(item)) next.push(item);
      }
      return { ...prev, operations: { ...prev.operations, [key]: next } };
    });
    clear();
  };

  const removeCustom = (
    key: 'customCargoTypes' | 'customPackages' | 'customHandlingTools',
    idx: number,
  ) => {
    onChangeScenario((prev) => ({
      ...prev,
      operations: {
        ...prev.operations,
        [key]: (prev.operations[key] || []).filter((_, i) => i !== idx),
      },
    }));
  };

  const addStdPackage = () => {
    const name = newStdPkg.trim();
    if (!name) return;
    if (catalog.packages.some((p) => p.name === name)) {
      void message.warning('该标准包装已存在');
      return;
    }
    const id = `pkg_${Date.now().toString(36)}`;
    onChangeCatalog((prev) => ({
      ...prev,
      packages: [...prev.packages, { id, name, icon: 'custom', aliases: [] }],
    }));
    onChangeScenario((prev) => ({
      ...prev,
      operations: { ...prev.operations, packageIds: [...prev.operations.packageIds, id] },
    }));
    setNewStdPkg('');
    void message.success(`已向标准库新增包装「${name}」`);
  };

  const sections: Array<{
    title: string;
    items: Array<{ id: string; name: string }>;
    selected: string[];
    idKey: 'cargoTypeIds' | 'packageIds' | 'handlingToolIds';
    customs: string[];
    customKey: 'customCargoTypes' | 'customPackages' | 'customHandlingTools';
    input: string;
    setInput: (v: string) => void;
    placeholder: string;
  }> = [
    {
      title: '货类',
      items: catalog.cargoTypes,
      selected: ops.cargoTypeIds,
      idKey: 'cargoTypeIds',
      customs: ops.customCargoTypes,
      customKey: 'customCargoTypes',
      input: cargoInput,
      setInput: setCargoInput,
      placeholder: '补充自定义货类',
    },
    {
      title: '包装',
      items: catalog.packages,
      selected: ops.packageIds,
      idKey: 'packageIds',
      customs: ops.customPackages,
      customKey: 'customPackages',
      input: pkgInput,
      setInput: setPkgInput,
      placeholder: '补充自定义包装',
    },
    {
      title: '装卸方式',
      items: catalog.handlingTools,
      selected: ops.handlingToolIds,
      idKey: 'handlingToolIds',
      customs: ops.customHandlingTools,
      customKey: 'customHandlingTools',
      input: toolInput,
      setInput: setToolInput,
      placeholder: '补充自定义装卸方式',
    },
  ];

  return (
    <div className="ud-ws-module-card">
      <div>
        <div className="text-title font-semibold text-1">03 货物与作业</div>
        <div className="ud-muted">多选标准项或补充自定义名称，并可直接扩充标准包装库</div>
      </div>

      {sections.map((sec) => (
        <div key={sec.title} className="ud-ws-item">
          <div className="font-semibold text-1 text-aux">{sec.title}</div>
          <div className="flex flex-wrap gap-2">
            {sec.items.map((item) => (
              <Checkbox
                key={item.id}
                checked={sec.selected.includes(item.id)}
                onChange={(e) => toggleOp(sec.idKey, item.id, e.target.checked)}
              >
                <span className="text-caption">{item.name}</span>
              </Checkbox>
            ))}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {sec.customs.map((c, idx) => (
              <Tag key={`${c}-${idx}`} closable onClose={() => removeCustom(sec.customKey, idx)}>
                {c}
              </Tag>
            ))}
            <Input
              value={sec.input}
              onChange={(e) => sec.setInput(e.target.value)}
              onPressEnter={() => addCustom(sec.customKey, sec.input, () => sec.setInput(''))}
              placeholder={sec.placeholder}
              style={{ width: 200 }}
            />
            <Button
              size="small"
              onClick={() => addCustom(sec.customKey, sec.input, () => sec.setInput(''))}
            >
              添加自定义
            </Button>
          </div>
        </div>
      ))}

      <div className="ud-ws-item">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-caption font-medium text-2">扩充标准包装库：</span>
          <Input
            value={newStdPkg}
            onChange={(e) => setNewStdPkg(e.target.value)}
            onPressEnter={addStdPackage}
            placeholder="例如：危化桶 / 折叠铁框"
            style={{ width: 220 }}
          />
          <Button size="small" icon={<PlusOutlined />} onClick={addStdPackage}>
            新增标准包装
          </Button>
        </div>
      </div>

      <div className="ud-form-grid-2">
        <label className="ud-field-label">
          单件规格
          <Input
            value={scenario.spec}
            placeholder="如 8–15 kg · 标品"
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, spec: e.target.value }))}
          />
        </label>
        <label className="ud-field-label">
          温区要求
          <Input
            value={scenario.temp}
            placeholder="如 双温 0–4℃ + 常温"
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, temp: e.target.value }))}
          />
        </label>
      </div>
      <label className="ud-field-label">
        装卸分工说明
        <Input
          value={scenario.role}
          placeholder="如 仓装 → 司卸+前置仓员接货"
          onChange={(e) => onChangeScenario((prev) => ({ ...prev, role: e.target.value }))}
        />
      </label>
      <label className="ud-field-label">
        机械化断层说明
        <Input.TextArea
          rows={2}
          value={scenario.cliff}
          onChange={(e) => onChangeScenario((prev) => ({ ...prev, cliff: e.target.value }))}
        />
      </label>
    </div>
  );
};

export const TimeMetricsModule: React.FC<WorkspaceModuleProps> = ({
  scenario,
  extra,
  onChangeScenario,
}) => {
  const blocks = scenario.schedule?.blocks || [];

  const addBlock = () => {
    const newBlock: TimeBlock = {
      id: v5Uid('tb'),
      type: 'drive',
      start: '08:00',
      end: '10:00',
      overnight: false,
    };
    onChangeScenario((prev) => ({
      ...prev,
      schedule: { blocks: [...(prev.schedule?.blocks || []), newBlock] },
    }));
  };

  const removeBlock = (idx: number) => {
    onChangeScenario((prev) => ({
      ...prev,
      schedule: { blocks: (prev.schedule?.blocks || []).filter((_, i) => i !== idx) },
    }));
  };

  const updateBlock = <K extends keyof TimeBlock>(idx: number, field: K, val: TimeBlock[K]) => {
    onChangeScenario((prev) => {
      const next = [...(prev.schedule?.blocks || [])];
      const cur = next[idx];
      if (!cur) return prev;
      const updated = { ...cur, [field]: val };
      if (field === 'start' || field === 'end') {
        const s = hhmmToMin(updated.start);
        const e = hhmmToMin(updated.end);
        if (Number.isFinite(s) && Number.isFinite(e) && e < s) {
          updated.overnight = true;
        }
      }
      next[idx] = updated;
      return { ...prev, schedule: { blocks: next } };
    });
  };

  return (
    <div className="ud-ws-module-card">
      <div className="ud-between">
        <div>
          <div className="text-title font-semibold text-1">04 时间与指标</div>
          <div className="ud-muted">支持 23:00–次日 06:30 跨午夜时段；0 显示为 0，留空为待采集</div>
        </div>
        <Button icon={<PlusOutlined />} onClick={addBlock}>
          添加时间段
        </Button>
      </div>

      <div className="ud-ws-item">
        <div className="font-semibold text-1 text-aux">作业时段</div>
        {blocks.length === 0 ? (
          <div className="ud-muted">暂未添加时段，点击右上角「添加时间段」</div>
        ) : (
          blocks.map((b, i) => (
            <div key={b.id} className="flex items-center gap-2 flex-wrap">
              <Select
                value={b.type}
                style={{ width: 92 }}
                options={V5_TIME_TYPES.map((t) => ({ value: t.id, label: t.name }))}
                onChange={(v) => updateBlock(i, 'type', v as TimeBlockType)}
              />
              <Input
                type="time"
                style={{ width: 120 }}
                value={b.start === '24:00' ? '23:59' : b.start}
                onChange={(e) => updateBlock(i, 'start', e.target.value)}
              />
              <Input
                type="time"
                style={{ width: 120 }}
                value={b.end === '24:00' ? '00:00' : b.end}
                onChange={(e) => updateBlock(i, 'end', e.target.value)}
              />
              <Checkbox
                checked={b.overnight}
                onChange={(e) => updateBlock(i, 'overnight', e.target.checked)}
              >
                <span className="text-caption">跨次日</span>
              </Checkbox>
              <Button size="small" type="text" danger onClick={() => removeBlock(i)}>
                删除
              </Button>
            </div>
          ))
        )}

        <div className="ud-form-grid-3 mt-1">
          <label className="ud-field-label">
            作业窗口说明
            <Input
              value={scenario.window}
              placeholder="如 23:00–06:30（夜间）"
              onChange={(e) => onChangeScenario((prev) => ({ ...prev, window: e.target.value }))}
            />
          </label>
          <label className="ud-field-label">
            出勤天数 (天/周)
            <InputNumber
              className="w-full"
              min={0}
              max={7}
              step={1}
              value={scenario.days}
              placeholder="待采集"
              onChange={(v) =>
                onChangeScenario((prev) => ({ ...prev, days: typeof v === 'number' ? v : null }))
              }
            />
          </label>
          <label className="ud-field-label">
            趟次
            <Input
              value={scenario.trips}
              placeholder="如 2–4 趟/日"
              onChange={(e) => onChangeScenario((prev) => ({ ...prev, trips: e.target.value }))}
            />
          </label>
        </div>

        <div className="ud-form-grid-2">
          <label className="ud-field-label">
            班次模式
            <Input
              value={scenario.shift}
              onChange={(e) => onChangeScenario((prev) => ({ ...prev, shift: e.target.value }))}
            />
          </label>
          <label className="ud-field-label">
            补能空档说明
            <Input
              value={scenario.charge}
              onChange={(e) => onChangeScenario((prev) => ({ ...prev, charge: e.target.value }))}
            />
          </label>
        </div>
      </div>

      <div className="ud-ws-item">
        <div className="font-semibold text-1 text-aux">里程与运营指标</div>
        <div className="ud-form-grid-4">
          <label className="ud-field-label">
            日均里程 (km)
            <InputNumber
              className="w-full"
              min={0}
              value={scenario.daily}
              placeholder="待采集"
              onChange={(v) =>
                onChangeScenario((prev) => ({ ...prev, daily: typeof v === 'number' ? v : null }))
              }
            />
          </label>
          <label className="ud-field-label">
            单趟里程 (km)
            <InputNumber
              className="w-full"
              min={0}
              value={scenario.trip}
              placeholder="待采集"
              onChange={(v) =>
                onChangeScenario((prev) => ({ ...prev, trip: typeof v === 'number' ? v : null }))
              }
            />
          </label>
          <label className="ud-field-label">
            配送半径 (km)
            <InputNumber
              className="w-full"
              min={0}
              value={scenario.radius}
              placeholder="待采集"
              onChange={(v) =>
                onChangeScenario((prev) => ({ ...prev, radius: typeof v === 'number' ? v : null }))
              }
            />
          </label>
          <label className="ud-field-label">
            单点停靠 (min)
            <InputNumber
              className="w-full"
              min={0}
              value={scenario.dwellMinutes}
              placeholder="待采集"
              onChange={(v) =>
                onChangeScenario((prev) => ({
                  ...prev,
                  dwellMinutes: typeof v === 'number' ? v : null,
                }))
              }
            />
          </label>
        </div>
        <div className="ud-form-grid-3">
          <label className="ud-field-label">
            停靠占比 (%)
            <InputNumber
              className="w-full"
              min={0}
              max={100}
              value={scenario.dwell}
              placeholder="待采集"
              onChange={(v) =>
                onChangeScenario((prev) => ({ ...prev, dwell: typeof v === 'number' ? v : null }))
              }
            />
          </label>
          <label className="ud-field-label">
            容积利用率 (%)
            <InputNumber
              className="w-full"
              min={0}
              max={100}
              value={scenario.vol}
              placeholder="待采集"
              onChange={(v) =>
                onChangeScenario((prev) => ({ ...prev, vol: typeof v === 'number' ? v : null }))
              }
            />
          </label>
          <label className="ud-field-label">
            载重利用率 (%)
            <InputNumber
              className="w-full"
              min={0}
              max={100}
              value={scenario.payload}
              placeholder="待采集"
              onChange={(v) =>
                onChangeScenario((prev) => ({
                  ...prev,
                  payload: typeof v === 'number' ? v : null,
                }))
              }
            />
          </label>
        </div>

        {extra.length > 0 && (
          <div className="ud-form-grid-3">
            {extra.map((x) => (
              <label key={x.key} className="ud-field-label">
                {x.label} ({x.unit})
                <InputNumber
                  className="w-full"
                  min={0}
                  value={typeof scenario[x.key] === 'number' ? (scenario[x.key] as number) : null}
                  placeholder="待采集"
                  onChange={(v) =>
                    onChangeScenario((prev) => ({
                      ...prev,
                      [x.key]: typeof v === 'number' ? v : null,
                    }))
                  }
                />
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const JudgementModule: React.FC<WorkspaceModuleProps> = ({
  scenario,
  onChangeScenario,
}) => {
  return (
    <div className="ud-ws-module-card">
      <div>
        <div className="text-title font-semibold text-1">05 研究判断</div>
        <div className="ud-muted">保留原文定义、证据等级、来源口径与待核实项</div>
      </div>

      <div className="ud-form-grid-3">
        <label className="ud-field-label">
          场景名称
          <Input
            value={scenario.name}
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, name: e.target.value }))}
          />
        </label>
        <label className="ud-field-label">
          研究边界
          <Input
            value={scenario.tier}
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, tier: e.target.value }))}
          />
        </label>
        <label className="ud-field-label">
          证据等级
          <Select
            value={scenario.level}
            options={V5_LEVELS.map((l) => ({ value: l, label: l }))}
            onChange={(v) =>
              onChangeScenario((prev) => ({ ...prev, level: v as EvidenceLevel }))
            }
          />
        </label>
      </div>

      <label className="ud-field-label">
        典型任务与定义
        <Input.TextArea
          rows={2}
          value={scenario.task}
          onChange={(e) => onChangeScenario((prev) => ({ ...prev, task: e.target.value }))}
        />
      </label>

      <div className="ud-form-grid-2">
        <label className="ud-field-label">
          路径与场地约束
          <Input
            value={scenario.c1}
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, c1: e.target.value }))}
          />
        </label>
        <label className="ud-field-label">
          节律与补能约束
          <Input
            value={scenario.c2}
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, c2: e.target.value }))}
          />
        </label>
        <label className="ud-field-label">
          货态与承载约束
          <Input
            value={scenario.c3}
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, c3: e.target.value }))}
          />
        </label>
        <label className="ud-field-label">
          装卸与交接约束
          <Input
            value={scenario.c4}
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, c4: e.target.value }))}
          />
        </label>
      </div>

      <div className="ud-form-grid-2">
        <label className="ud-field-label">
          切换条件
          <Input.TextArea
            rows={2}
            value={scenario.rule}
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, rule: e.target.value }))}
          />
        </label>
        <label className="ud-field-label">
          运力归属
          <Input.TextArea
            rows={2}
            value={scenario.owner}
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, owner: e.target.value }))}
          />
        </label>
      </div>

      <label className="ud-field-label">
        无人车候选要求
        <Input.TextArea
          rows={3}
          value={scenario.requirements}
          onChange={(e) =>
            onChangeScenario((prev) => ({ ...prev, requirements: e.target.value }))
          }
        />
      </label>

      <div className="ud-form-grid-3">
        <label className="ud-field-label">
          调研日期
          <Input
            type="date"
            value={scenario.date}
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, date: e.target.value }))}
          />
        </label>
        <label className="ud-field-label">
          测量口径
          <Input
            value={scenario.scope}
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, scope: e.target.value }))}
          />
        </label>
        <label className="ud-field-label">
          车型规格汇总（可选）
          <Input
            value={scenario.size}
            onChange={(e) => onChangeScenario((prev) => ({ ...prev, size: e.target.value }))}
          />
        </label>
      </div>

      <label className="ud-field-label">
        证据来源
        <Input.TextArea
          rows={2}
          value={scenario.source}
          onChange={(e) => onChangeScenario((prev) => ({ ...prev, source: e.target.value }))}
        />
      </label>

      <label className="ud-field-label">
        待核实项 / 缺口
        <Input.TextArea
          rows={2}
          value={scenario.gap}
          onChange={(e) => onChangeScenario((prev) => ({ ...prev, gap: e.target.value }))}
        />
      </label>
    </div>
  );
};
