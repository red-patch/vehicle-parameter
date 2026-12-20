// 通用多传感器套件编辑器（位于 ParameterPanel「感知」域）。
// 零硬编码色值/字号，严格遵守 tokens:hygiene 与 Zod v4 校验契约。

import { useMemo, useState } from 'react';
import {
  Button,
  Input,
  InputNumber,
  Modal,
  Select,
  Switch,
  Tag,
  Tooltip,
  message,
} from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  PlusOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import {
  resolveActiveSensorKit,
  unbindMountGroupSensors,
} from '../sensorKit/blindSpotEngine';
import {
  cloneSensorKit,
  getSensorKitPresetById,
  SENSOR_KIT_PRESETS,
} from '../sensorKit/presets';
import {
  MAX_MOUNT_GROUPS,
  MAX_SENSORS,
  parseSensorKitJson,
  RECTILINEAR_MAX_HFOV_DEG,
  RECTILINEAR_MAX_VFOV_HALF_DEG,
  resolveEffectiveFovModel,
} from '../sensorKit/schema';
import {
  SENSOR_FOV_MODEL_LABELS,
  SENSOR_MODALITY_LABELS,
  SENSOR_MOUNT_ANCHOR_LABELS,
  SENSOR_MOUNT_GROUP_SHAPE_LABELS,
  type SensorFovModel,
  type SensorKitConfig,
  type SensorModality,
  type SensorMountAnchor,
  type SensorMountGroup,
  type SensorMountGroupShape,
  type SensorNode,
  type Vec3,
} from '../sensorKit/types';
import type { VehicleParams } from '../types';

interface SensorKitPanelProps {
  params: VehicleParams;
  selectedSensorId: string | null;
  onSelectSensor: (sensorId: string | null) => void;
  onPreviewSensorKit: (next: SensorKitConfig) => void;
  onCommitSensorKit: (next: SensorKitConfig, reason?: string) => void;
}

const ANCHOR_OPTIONS = (Object.keys(SENSOR_MOUNT_ANCHOR_LABELS) as SensorMountAnchor[]).map(k => ({
  value: k,
  label: SENSOR_MOUNT_ANCHOR_LABELS[k],
}));

const MODALITY_OPTIONS = (Object.keys(SENSOR_MODALITY_LABELS) as SensorModality[]).map(k => ({
  value: k,
  label: SENSOR_MODALITY_LABELS[k],
}));

const FOV_MODEL_OPTIONS = (Object.keys(SENSOR_FOV_MODEL_LABELS) as SensorFovModel[]).map(k => ({
  value: k,
  label: SENSOR_FOV_MODEL_LABELS[k],
}));

const GROUP_SHAPE_OPTIONS = (
  Object.keys(SENSOR_MOUNT_GROUP_SHAPE_LABELS) as SensorMountGroupShape[]
).map(k => ({
  value: k,
  label: SENSOR_MOUNT_GROUP_SHAPE_LABELS[k],
}));

function modalityTagColor(modality: SensorModality): string {
  if (modality === 'lidar') return 'blue';
  if (modality === 'camera') return 'green';
  return 'orange';
}

const Vec3Input = ({
  label,
  value,
  unit,
  step = 10,
  min,
  max,
  labels = ['X', 'Y', 'Z'],
  onChange,
}: {
  label: string;
  value: Vec3;
  unit: string;
  step?: number;
  min?: number;
  max?: number;
  labels?: [string, string, string];
  onChange: (next: Vec3) => void;
}) => (
  <div className="flex flex-col gap-1">
    <span className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
      {label} ({unit})
    </span>
    <div className="grid grid-cols-3 gap-1">
      {([0, 1, 2] as const).map(idx => (
        <InputNumber
          key={idx}
          size="small"
          className="w-full"
          prefix={labels[idx]}
          value={value[idx]}
          step={step}
          min={min}
          max={max}
          onChange={v => {
            if (typeof v !== 'number' || !Number.isFinite(v)) return;
            const next: Vec3 = [...value];
            next[idx] = v;
            onChange(next);
          }}
        />
      ))}
    </div>
  </div>
);

const SensorKitPanel = ({
  params,
  selectedSensorId,
  onSelectSensor,
  onPreviewSensorKit,
  onCommitSensorKit,
}: SensorKitPanelProps) => {
  const activeKit = useMemo(() => resolveActiveSensorKit(params), [params]);
  const isLegacyMode = params.sensorKit === undefined;

  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importJsonText, setImportJsonText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  const commitKit = (updater: (draft: SensorKitConfig) => SensorKitConfig | void, reason?: string) => {
    const draft = cloneSensorKit(activeKit);
    const result = updater(draft) ?? draft;
    onCommitSensorKit(result, reason);
  };

  const previewKit = (updater: (draft: SensorKitConfig) => SensorKitConfig | void) => {
    const draft = cloneSensorKit(activeKit);
    const result = updater(draft) ?? draft;
    onPreviewSensorKit(result);
  };

  const handleSelectPreset = (presetId: string) => {
    const preset = getSensorKitPresetById(presetId);
    if (!preset) return;
    onCommitSensorKit(preset, `已切换感知套件预设「${preset.name}」`);
    onSelectSensor(null);
  };

  const handleDuplicateCustom = () => {
    const copy = cloneSensorKit(activeKit);
    copy.id = `custom-${Date.now()}`;
    copy.name = `${activeKit.name} (自定义)`;
    copy.vendorTag = 'Custom';
    onCommitSensorKit(copy, '已复制为自定义感知套件');
    message.success('已复制为自定义套件，可自由增删与导出');
  };

  const handleExportJson = () => {
    const json = JSON.stringify(activeKit, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeKit.id || 'sensor-kit'}.json`;
    a.click();
    URL.revokeObjectURL(url);
    message.success('已导出感知套件 JSON');
  };

  const handleConfirmImport = () => {
    const res = parseSensorKitJson(importJsonText);
    if (!res.ok) {
      setImportError(res.error);
      return;
    }
    setImportError(null);
    setShowImportModal(false);
    setImportJsonText('');
    onCommitSensorKit(res.data, `已导入感知套件「${res.data.name}」`);
    message.success(`已导入「${res.data.name}」（${res.data.sensors.length} 颗传感器）`);
  };

  const handleAddGroup = () => {
    if (activeKit.mountGroups.length >= MAX_MOUNT_GROUPS) {
      message.warning(`载体数量已达上限（${MAX_MOUNT_GROUPS}）`);
      return;
    }
    const newId = `group_${Date.now().toString(36)}`;
    const newGroup: SensorMountGroup = {
      id: newId,
      name: `自定义载体 #${activeKit.mountGroups.length + 1}`,
      shape: 'bracket',
      anchor: 'roof_front',
      offsetMm: [0, 0, 0],
      sizeMm: [240, 600, 140],
      orientationDeg: [0, 0, 0],
    };
    commitKit(d => {
      d.mountGroups.push(newGroup);
    }, '新增安装载体');
    setExpandedGroupId(newId);
  };

  const handleDeleteGroup = (group: SensorMountGroup) => {
    const boundCount = activeKit.sensors.filter(
      s => s.mount.kind === 'group' && s.mount.groupId === group.id,
    ).length;

    if (boundCount === 0) {
      commitKit(d => {
        d.mountGroups = d.mountGroups.filter(g => g.id !== group.id);
      }, `删除载体 ${group.name}`);
      return;
    }

    Modal.confirm({
      title: `删除载体「${group.name}」`,
      content: `该载体下挂载了 ${boundCount} 颗传感器，请选择处理方式：`,
      okText: '解绑保留传感器（转为整车绝对坐标）',
      cancelText: '连同下属传感器删除',
      closable: true,
      maskClosable: true,
      onOk: () => {
        const next = unbindMountGroupSensors(params, activeKit, group.id);
        onCommitSensorKit(next, `已解绑并删除载体 ${group.name}`);
        message.success(`已将 ${boundCount} 颗传感器转为整车绝对坐标保留`);
      },
      onCancel: () => {
        commitKit(d => {
          d.mountGroups = d.mountGroups.filter(g => g.id !== group.id);
          d.sensors = d.sensors.filter(
            s => !(s.mount.kind === 'group' && s.mount.groupId === group.id),
          );
        }, `级联删除载体 ${group.name}`);
      },
    });
  };

  const handleAddSensor = () => {
    if (activeKit.sensors.length >= MAX_SENSORS) {
      message.warning(`传感器数量已达上限（${MAX_SENSORS}）`);
      return;
    }
    const idx = activeKit.sensors.length + 1;
    const newId = `sensor_${Date.now().toString(36)}`;
    const newSensor: SensorNode = {
      id: newId,
      code: `S${idx}`,
      name: `新增传感器 #${idx}`,
      modality: 'lidar',
      fovModel: 'spherical',
      enabled: true,
      mount: { kind: 'anchor', anchor: 'roof_front', offsetMm: [40, 0, 80] },
      orientationDeg: [0, -15, 0],
      hFovDeg: 120,
      vFovUpDeg: 15,
      vFovDownDeg: 35,
      minRangeM: 0.2,
      maxRangeM: 60,
    };
    commitKit(d => {
      d.sensors.push(newSensor);
    }, `新增传感器 ${newSensor.code}`);
    onSelectSensor(newId);
  };

  const handleDeleteSensor = (sensorId: string) => {
    commitKit(d => {
      d.sensors = d.sensors.filter(s => s.id !== sensorId);
    }, '删除传感器');
    if (selectedSensorId === sensorId) onSelectSensor(null);
  };

  const updateSensor = (
    sensorId: string,
    patchFn: (node: SensorNode) => void,
    mode: 'preview' | 'commit' = 'commit',
  ) => {
    const fn = (d: SensorKitConfig) => {
      const target = d.sensors.find(s => s.id === sensorId);
      if (target) patchFn(target);
    };
    if (mode === 'preview') previewKit(fn);
    else commitKit(fn);
  };

  const updateGroup = (
    groupId: string,
    patchFn: (group: SensorMountGroup) => void,
    mode: 'preview' | 'commit' = 'commit',
  ) => {
    const fn = (d: SensorKitConfig) => {
      const target = d.mountGroups.find(g => g.id === groupId);
      if (target) patchFn(target);
    };
    if (mode === 'preview') previewKit(fn);
    else commitKit(fn);
  };

  const presetSelectValue = SENSOR_KIT_PRESETS.some(p => p.id === activeKit.id)
    ? activeKit.id
    : undefined;

  const enabledCount = activeKit.sensors.filter(s => s.enabled).length;

  return (
    <div className="flex flex-col gap-2.5">
      {/* 1. 套件预设选择与导入/导出 */}
      <div
        className="rounded-lg border border-default p-2.5 flex flex-col gap-2"
        style={{ background: 'var(--surface-3)' }}
      >
        <div className="flex items-center justify-between gap-1">
          <span className="text-1 font-medium" style={{ fontSize: 'var(--fs-aux)' }}>
            多传感器套件方案
          </span>
          <span className="text-3 font-mono tabular-nums" style={{ fontSize: 'var(--fs-caption)' }}>
            {enabledCount}/{activeKit.sensors.length} 启用
          </span>
        </div>

        <Select
          size="small"
          className="w-full"
          placeholder={activeKit.name}
          value={presetSelectValue}
          onChange={handleSelectPreset}
          options={SENSOR_KIT_PRESETS.map(p => ({
            value: p.id,
            label: p.name,
          }))}
        />

        {isLegacyMode && (
          <div className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
            当前为老存档兼容映射态；切换预设或编辑任意传感器后将物化为完整套件。
          </div>
        )}

        <div className="flex items-center gap-1.5 flex-wrap">
          <Tooltip title="基于当前套件复制为自定义版本">
            <Button size="small" icon={<CopyOutlined />} onClick={handleDuplicateCustom}>
              复制
            </Button>
          </Tooltip>
          <Tooltip title="从 JSON 导入通用传感器套件（Zod v4 校验）">
            <Button size="small" icon={<UploadOutlined />} onClick={() => setShowImportModal(true)}>
              导入
            </Button>
          </Tooltip>
          <Tooltip title="导出当前传感器套件 JSON">
            <Button size="small" icon={<DownloadOutlined />} onClick={handleExportJson}>
              导出
            </Button>
          </Tooltip>
        </div>
      </div>

      {/* 2. 安装载体（MountGroups）微调 */}
      <div className="rounded-lg border border-default p-2.5 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-2 font-medium" style={{ fontSize: 'var(--fs-aux)' }}>
            安装载体 ({activeKit.mountGroups.length})
          </span>
          <Button size="small" type="text" icon={<PlusOutlined />} onClick={handleAddGroup}>
            添加载体
          </Button>
        </div>

        {activeKit.mountGroups.length === 0 ? (
          <div className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
            无实体载体（全部传感器直接挂接车身锚点）
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {activeKit.mountGroups.map(group => {
              const expanded = expandedGroupId === group.id;
              return (
                <div
                  key={group.id}
                  className="rounded border border-default p-2 flex flex-col gap-1.5"
                  style={{ background: 'var(--surface-2)' }}
                >
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      className="text-left text-1 font-medium truncate flex-1 bg-transparent border-0 p-0 cursor-pointer"
                      style={{ fontSize: 'var(--fs-aux)' }}
                      onClick={() => setExpandedGroupId(expanded ? null : group.id)}
                    >
                      {expanded ? '▾ ' : '▸ '}
                      {group.name}
                    </button>
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() => handleDeleteGroup(group)}
                    />
                  </div>

                  {expanded && (
                    <div className="flex flex-col gap-2 pt-1 border-t border-default">
                      <div className="grid grid-cols-2 gap-1.5">
                        <Select
                          size="small"
                          value={group.shape}
                          options={GROUP_SHAPE_OPTIONS}
                          onChange={v =>
                            updateGroup(group.id, g => {
                              g.shape = v as SensorMountGroupShape;
                              if (g.shape !== 'none' && !g.sizeMm) {
                                g.sizeMm = [260, 1200, 180];
                              }
                            })
                          }
                        />
                        <Select
                          size="small"
                          value={group.anchor}
                          options={ANCHOR_OPTIONS}
                          onChange={v =>
                            updateGroup(group.id, g => {
                              g.anchor = v as SensorMountAnchor;
                            })
                          }
                        />
                      </div>

                      <Vec3Input
                        label="载体偏移"
                        value={group.offsetMm}
                        unit="mm"
                        step={10}
                        onChange={next =>
                          updateGroup(
                            group.id,
                            g => {
                              g.offsetMm = next;
                            },
                            'commit',
                          )
                        }
                      />

                      {group.shape !== 'none' && group.sizeMm && (
                        <Vec3Input
                          label="载体尺寸"
                          value={group.sizeMm}
                          unit="mm"
                          labels={['L', 'W', 'H']}
                          min={20}
                          max={4000}
                          step={10}
                          onChange={next =>
                            updateGroup(
                              group.id,
                              g => {
                                g.sizeMm = next;
                              },
                              'commit',
                            )
                          }
                        />
                      )}

                      <Vec3Input
                        label="载体姿态"
                        value={group.orientationDeg ?? [0, 0, 0]}
                        unit="°"
                        labels={['Y', 'P', 'R']}
                        min={-180}
                        max={180}
                        step={1}
                        onChange={next =>
                          updateGroup(
                            group.id,
                            g => {
                              g.orientationDeg = next;
                            },
                            'commit',
                          )
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. 分组传感器清单与展开参数编辑器 */}
      <div className="rounded-lg border border-default p-2.5 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-2 font-medium" style={{ fontSize: 'var(--fs-aux)' }}>
            传感器节点 ({activeKit.sensors.length})
          </span>
          <Button size="small" type="text" icon={<PlusOutlined />} onClick={handleAddSensor}>
            添加节点
          </Button>
        </div>

        <div className="flex flex-col gap-1.5">
          {activeKit.sensors.map(sensor => {
            const isSelected = selectedSensorId === sensor.id;
            const effectiveModel = resolveEffectiveFovModel(sensor);

            return (
              <div
                key={sensor.id}
                className="rounded border p-2 flex flex-col gap-1.5 transition-colors"
                style={{
                  background: isSelected ? 'var(--brand-weak)' : 'var(--surface-2)',
                  borderColor: isSelected ? 'var(--brand)' : 'var(--border-default)',
                }}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <button
                    type="button"
                    className="flex items-center gap-1.5 flex-1 min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer"
                    onClick={() => onSelectSensor(isSelected ? null : sensor.id)}
                  >
                    <Tag color={modalityTagColor(sensor.modality)} className="m-0 font-mono">
                      {sensor.code}
                    </Tag>
                    <span className="text-1 truncate" style={{ fontSize: 'var(--fs-aux)' }}>
                      {sensor.name}
                    </span>
                  </button>

                  <Switch
                    size="small"
                    checked={sensor.enabled}
                    onChange={checked =>
                      updateSensor(sensor.id, n => {
                        n.enabled = checked;
                      })
                    }
                  />
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => handleDeleteSensor(sensor.id)}
                  />
                </div>

                {isSelected && (
                  <div className="flex flex-col gap-2 pt-2 border-t border-default">
                    <div className="grid grid-cols-3 gap-1.5">
                      <Input
                        size="small"
                        value={sensor.code}
                        maxLength={12}
                        placeholder="代号"
                        onChange={e =>
                          updateSensor(
                            sensor.id,
                            n => {
                              n.code = e.target.value || n.code;
                            },
                            'preview',
                          )
                        }
                        onBlur={() => commitKit(d => d)}
                      />
                      <Input
                        size="small"
                        className="col-span-2"
                        value={sensor.name}
                        maxLength={40}
                        placeholder="名称"
                        onChange={e =>
                          updateSensor(
                            sensor.id,
                            n => {
                              n.name = e.target.value || n.name;
                            },
                            'preview',
                          )
                        }
                        onBlur={() => commitKit(d => d)}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <Select
                        size="small"
                        value={sensor.modality}
                        options={MODALITY_OPTIONS}
                        onChange={v =>
                          updateSensor(sensor.id, n => {
                            n.modality = v as SensorModality;
                          })
                        }
                      />
                      <Select
                        size="small"
                        value={effectiveModel}
                        options={FOV_MODEL_OPTIONS}
                        onChange={v => {
                          const nextModel = v as SensorFovModel;
                          let clamped = false;
                          updateSensor(sensor.id, n => {
                            n.fovModel = nextModel;
                            if (nextModel === 'rectilinear') {
                              if (n.hFovDeg > RECTILINEAR_MAX_HFOV_DEG) {
                                n.hFovDeg = RECTILINEAR_MAX_HFOV_DEG;
                                clamped = true;
                              }
                              if (n.vFovUpDeg > RECTILINEAR_MAX_VFOV_HALF_DEG) {
                                n.vFovUpDeg = RECTILINEAR_MAX_VFOV_HALF_DEG;
                                clamped = true;
                              }
                              if (n.vFovDownDeg > RECTILINEAR_MAX_VFOV_HALF_DEG) {
                                n.vFovDownDeg = RECTILINEAR_MAX_VFOV_HALF_DEG;
                                clamped = true;
                              }
                            }
                          });
                          if (clamped) {
                            message.info(
                              `已自动将针孔视场角截断至安全上限（H≤${RECTILINEAR_MAX_HFOV_DEG}°, V≤${RECTILINEAR_MAX_VFOV_HALF_DEG}°）`,
                            );
                          }
                        }}
                      />
                    </div>

                    {/* 挂载方式：载体 vs 锚点 */}
                    <div className="grid grid-cols-2 gap-1.5">
                      <Select
                        size="small"
                        value={sensor.mount.kind}
                        options={[
                          {
                            value: 'group',
                            label: '挂载于载体',
                            disabled: activeKit.mountGroups.length === 0,
                          },
                          { value: 'anchor', label: '车身基准锚点' },
                        ]}
                        onChange={v =>
                          updateSensor(sensor.id, n => {
                            if (v === 'group' && activeKit.mountGroups.length > 0) {
                              n.mount = {
                                kind: 'group',
                                groupId: activeKit.mountGroups[0].id,
                                localOffsetMm: [0, 0, 80],
                              };
                            } else {
                              n.mount = {
                                kind: 'anchor',
                                anchor: 'roof_front',
                                offsetMm: [0, 0, 80],
                              };
                            }
                          })
                        }
                      />
                      {sensor.mount.kind === 'group' ? (
                        <Select
                          size="small"
                          value={sensor.mount.groupId}
                          options={activeKit.mountGroups.map(g => ({
                            value: g.id,
                            label: g.name,
                          }))}
                          onChange={gid =>
                            updateSensor(sensor.id, n => {
                              if (n.mount.kind === 'group') n.mount.groupId = gid;
                            })
                          }
                        />
                      ) : (
                        <Select
                          size="small"
                          value={sensor.mount.anchor}
                          options={ANCHOR_OPTIONS}
                          onChange={anc =>
                            updateSensor(sensor.id, n => {
                              if (n.mount.kind === 'anchor') {
                                n.mount.anchor = anc as SensorMountAnchor;
                              }
                            })
                          }
                        />
                      )}
                    </div>

                    <Vec3Input
                      label={sensor.mount.kind === 'group' ? '局部偏移 localOffsetMm' : '锚点偏移 offsetMm'}
                      value={
                        sensor.mount.kind === 'group'
                          ? sensor.mount.localOffsetMm
                          : sensor.mount.offsetMm
                      }
                      unit="mm"
                      step={10}
                      onChange={next =>
                        updateSensor(sensor.id, n => {
                          if (n.mount.kind === 'group') n.mount.localOffsetMm = next;
                          else n.mount.offsetMm = next;
                        })
                      }
                    />

                    <Vec3Input
                      label="姿态角 orientationDeg"
                      value={sensor.orientationDeg}
                      unit="°"
                      labels={['Y', 'P', 'R']}
                      min={-180}
                      max={180}
                      step={1}
                      onChange={next =>
                        updateSensor(sensor.id, n => {
                          n.orientationDeg = next;
                        })
                      }
                    />

                    <div className="grid grid-cols-3 gap-1">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
                          水平 FOV (°)
                        </span>
                        <InputNumber
                          size="small"
                          className="w-full"
                          min={5}
                          max={effectiveModel === 'rectilinear' ? RECTILINEAR_MAX_HFOV_DEG : 360}
                          value={sensor.hFovDeg}
                          onChange={v => {
                            if (typeof v !== 'number' || !Number.isFinite(v)) return;
                            updateSensor(sensor.id, n => {
                              n.hFovDeg = v;
                            });
                          }}
                        />
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
                          上视 (°)
                        </span>
                        <InputNumber
                          size="small"
                          className="w-full"
                          min={0}
                          max={effectiveModel === 'rectilinear' ? RECTILINEAR_MAX_VFOV_HALF_DEG : 90}
                          value={sensor.vFovUpDeg}
                          onChange={v => {
                            if (typeof v !== 'number' || !Number.isFinite(v)) return;
                            updateSensor(sensor.id, n => {
                              n.vFovUpDeg = v;
                            });
                          }}
                        />
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
                          下视 (°)
                        </span>
                        <InputNumber
                          size="small"
                          className="w-full"
                          min={0}
                          max={effectiveModel === 'rectilinear' ? RECTILINEAR_MAX_VFOV_HALF_DEG : 90}
                          value={sensor.vFovDownDeg}
                          onChange={v => {
                            if (typeof v !== 'number' || !Number.isFinite(v)) return;
                            updateSensor(sensor.id, n => {
                              n.vFovDownDeg = v;
                            });
                          }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <div className="flex flex-col gap-0.5">
                        <span className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
                          盲区近距 minRange (m)
                        </span>
                        <InputNumber
                          size="small"
                          className="w-full"
                          min={0}
                          max={Math.max(0, sensor.maxRangeM - 0.1)}
                          step={0.1}
                          value={sensor.minRangeM}
                          onChange={v => {
                            if (typeof v !== 'number' || !Number.isFinite(v)) return;
                            updateSensor(sensor.id, n => {
                              n.minRangeM = v;
                            });
                          }}
                        />
                      </div>
                      <div className="flex flex-col gap-0.5">
                        <span className="text-3" style={{ fontSize: 'var(--fs-caption)' }}>
                          最大测距 maxRange (m)
                        </span>
                        <InputNumber
                          size="small"
                          className="w-full"
                          min={sensor.minRangeM + 0.5}
                          max={500}
                          step={5}
                          value={sensor.maxRangeM}
                          onChange={v => {
                            if (typeof v !== 'number' || !Number.isFinite(v)) return;
                            updateSensor(sensor.id, n => {
                              n.maxRangeM = v;
                            });
                          }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* JSON 导入弹窗 */}
      <Modal
        title="导入通用传感器套件 JSON"
        open={showImportModal}
        onCancel={() => {
          setShowImportModal(false);
          setImportError(null);
        }}
        onOk={handleConfirmImport}
        okText="校验并导入"
        cancelText="取消"
      >
        <div className="flex flex-col gap-2">
          <Input.TextArea
            rows={10}
            value={importJsonText}
            onChange={e => {
              setImportJsonText(e.target.value);
              setImportError(null);
            }}
            placeholder='粘贴符合 SensorKitConfig (schemaVersion: 1) 的 JSON 内容…'
          />
          {importError && (
            <div className="text-danger" style={{ fontSize: 'var(--fs-caption)' }}>
              校验失败：{importError}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
};

export default SensorKitPanel;
