import React, { useState } from 'react';
import { Button, Empty, Modal, Popconfirm, Segmented, Select } from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  DiffOutlined,
  HistoryOutlined,
  PlusOutlined,
  RollbackOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import type {
  ExtraMetricDef,
  UrbanDeliveryCatalog,
  UrbanDeliveryScenario,
} from '../../utils/urbanDelivery/types';
import {
  EvidenceBadge,
  FleetVisual,
  MetricsVisual,
  OperationsVisual,
  RouteVisual,
  TimelineVisual,
} from './ScenarioVisualParts';
import {
  FleetModule,
  JudgementModule,
  OperationsModule,
  RouteModule,
  TimeMetricsModule,
} from './WorkspaceModules';

type ModuleKey = 'route' | 'fleet' | 'ops' | 'time' | 'judge';

interface WorkspaceViewProps {
  scenarios: UrbanDeliveryScenario[];
  activeSceneId: string;
  workCopy: UrbanDeliveryScenario | null;
  workCatalog: UrbanDeliveryCatalog;
  extra: ExtraMetricDef[];
  workDirty: boolean;
  onSelectScene: (id: string) => void;
  onChangeWorkCopy: (updater: (prev: UrbanDeliveryScenario) => UrbanDeliveryScenario) => void;
  onChangeWorkCatalog: (updater: (prev: UrbanDeliveryCatalog) => UrbanDeliveryCatalog) => void;
  onAddNewScene: () => void;
  onCloneVariant: () => void;
  onDeleteScene: () => void;
  onCancelWorkCopy: () => void;
  onSaveWorkCopy: () => void;
  onOpenDiff: () => void;
  onOpenHistory: () => void;
}

const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  scenarios,
  activeSceneId,
  workCopy,
  workCatalog,
  extra,
  workDirty,
  onSelectScene,
  onChangeWorkCopy,
  onChangeWorkCatalog,
  onAddNewScene,
  onCloneVariant,
  onDeleteScene,
  onCancelWorkCopy,
  onSaveWorkCopy,
  onOpenDiff,
  onOpenHistory,
}) => {
  const [moduleKey, setModuleKey] = useState<ModuleKey>('route');
  const [pendingSwitchId, setPendingSwitchId] = useState<string | null>(null);

  const handleSceneSelect = (nextId: string) => {
    if (nextId === activeSceneId) return;
    if (workDirty) {
      setPendingSwitchId(nextId);
      return;
    }
    onSelectScene(nextId);
  };

  return (
    <div className="ud-workspace">
      <div className="ud-ws-toolbar">
        <div className="flex items-center gap-2 flex-wrap">
          <Select
            value={activeSceneId || undefined}
            onChange={handleSceneSelect}
            style={{ width: 220 }}
            placeholder="选择场景"
            options={scenarios.map((s, idx) => ({
              value: s.id,
              label: `${String(idx + 1).padStart(2, '0')} · ${s.name || '未命名场景'}`,
            }))}
          />
          <span className={`ud-chip ${workDirty ? 'ud-chip-warning' : 'ud-chip-success'}`}>
            {workDirty ? '有未保存修改' : '已同步草稿'}
          </span>
          <Button icon={<PlusOutlined />} onClick={onAddNewScene}>
            新增场景
          </Button>
          {workCopy && (
            <Button icon={<CopyOutlined />} onClick={onCloneVariant}>
              复制变体
            </Button>
          )}
          {workCopy && scenarios.length > 1 && (
            <Popconfirm
              title="确定从草稿删除当前场景？"
              description="发布前不影响正式展示页。"
              okText="删除"
              cancelText="取消"
              onConfirm={onDeleteScene}
            >
              <Button danger icon={<DeleteOutlined />}>
                删除场景
              </Button>
            </Popconfirm>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button icon={<DiffOutlined />} onClick={onOpenDiff}>
            查看变更
          </Button>
          <Button icon={<HistoryOutlined />} onClick={onOpenHistory}>
            版本记录
          </Button>
          <Button icon={<RollbackOutlined />} disabled={!workDirty} onClick={onCancelWorkCopy}>
            取消
          </Button>
          <Button type="primary" icon={<SaveOutlined />} onClick={onSaveWorkCopy}>
            保存到草稿
          </Button>
        </div>
      </div>

      {!workCopy ? (
        <div className="ud-panel">
          <Empty description="暂无场景，请点击「新增场景」" />
        </div>
      ) : (
        <div className="ud-ws-grid">
          <div className="ud-ws-editor">
            <Segmented
              value={moduleKey}
              onChange={(val) => setModuleKey(val as ModuleKey)}
              options={[
                { value: 'route', label: '01 运输链路' },
                { value: 'fleet', label: '02 车型与运力' },
                { value: 'ops', label: '03 货物与作业' },
                { value: 'time', label: '04 时间与指标' },
                { value: 'judge', label: '05 研究判断' },
              ]}
            />
            {moduleKey === 'route' && (
              <RouteModule
                scenario={workCopy}
                catalog={workCatalog}
                extra={extra}
                onChangeScenario={onChangeWorkCopy}
                onChangeCatalog={onChangeWorkCatalog}
              />
            )}
            {moduleKey === 'fleet' && (
              <FleetModule
                scenario={workCopy}
                catalog={workCatalog}
                extra={extra}
                onChangeScenario={onChangeWorkCopy}
                onChangeCatalog={onChangeWorkCatalog}
              />
            )}
            {moduleKey === 'ops' && (
              <OperationsModule
                scenario={workCopy}
                catalog={workCatalog}
                extra={extra}
                onChangeScenario={onChangeWorkCopy}
                onChangeCatalog={onChangeWorkCatalog}
              />
            )}
            {moduleKey === 'time' && (
              <TimeMetricsModule
                scenario={workCopy}
                catalog={workCatalog}
                extra={extra}
                onChangeScenario={onChangeWorkCopy}
                onChangeCatalog={onChangeWorkCatalog}
              />
            )}
            {moduleKey === 'judge' && (
              <JudgementModule
                scenario={workCopy}
                catalog={workCatalog}
                extra={extra}
                onChangeScenario={onChangeWorkCopy}
                onChangeCatalog={onChangeWorkCatalog}
              />
            )}
          </div>

          <aside className="ud-ws-preview" aria-label="实时预览">
            <div className="pb-2 border-b border-default">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-section font-semibold text-1">
                  {workCopy.name || '未命名场景'}
                </span>
                <EvidenceBadge level={workCopy.level} />
              </div>
              <div className="ud-muted mt-1">
                {workCopy.tier || '研究边界待采集'}
                {workCopy.task ? ` · ${workCopy.task}` : ''}
              </div>
            </div>

            <div className="ud-ws-preview-sec">
              <div className="ud-between">
                <span className="text-caption font-semibold text-brand">01 运输链路</span>
                <span className="ud-muted">{workCopy.segments.length} 段</span>
              </div>
              <RouteVisual scenario={workCopy} catalog={workCatalog} compact={false} />
            </div>

            <div className="ud-ws-preview-sec">
              <div className="ud-between">
                <span className="text-caption font-semibold text-brand">02 车型与运力</span>
                <span className="ud-muted">{workCopy.fleetGroupsV5.length} 组</span>
              </div>
              <FleetVisual scenario={workCopy} catalog={workCatalog} compact={false} />
            </div>

            <div className="ud-ws-preview-sec">
              <span className="text-caption font-semibold text-brand">03 货物与作业</span>
              <OperationsVisual scenario={workCopy} catalog={workCatalog} />
            </div>

            <div className="ud-ws-preview-sec">
              <span className="text-caption font-semibold text-brand">04 时间与指标</span>
              <TimelineVisual scenario={workCopy} compact={false} />
              <div className="mt-1">
                <MetricsVisual scenario={workCopy} />
              </div>
            </div>

            <div className="ud-ws-preview-sec">
              <span className="text-caption font-semibold text-brand">05 研究判断与缺口</span>
              {workCopy.source && <div className="ud-sub">来源：{workCopy.source}</div>}
              {workCopy.scope && <div className="ud-sub">口径：{workCopy.scope}</div>}
              {workCopy.gap && (
                <div className="ud-chip ud-chip-warning whitespace-normal self-start">
                  {workCopy.gap}
                </div>
              )}
              {!workCopy.source && !workCopy.scope && !workCopy.gap && (
                <span className="ud-muted">待补充来源、口径与待核实项</span>
              )}
            </div>
          </aside>
        </div>
      )}

      <Modal
        open={Boolean(pendingSwitchId)}
        title="放弃未保存的修改？"
        destroyOnHidden
        okText="放弃并切换"
        cancelText="留在此处"
        onCancel={() => setPendingSwitchId(null)}
        onOk={() => {
          if (pendingSwitchId) onSelectScene(pendingSwitchId);
          setPendingSwitchId(null);
        }}
      >
        <p className="text-2 text-body">当前场景有未保存修改，切换场景将放弃这些修改。</p>
      </Modal>
    </div>
  );
};

export default WorkspaceView;
