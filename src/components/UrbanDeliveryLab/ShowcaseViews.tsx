import React, { useMemo, useState } from 'react';
import { Button, Descriptions, Empty, Segmented, Select, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { EditOutlined, ReloadOutlined } from '@ant-design/icons';
import SearchInput from '../common/SearchInput';
import { compactPagination } from '../common/tablePresets';
import { NODE_GLYPHS } from '../../utils/urbanDelivery/assets';
import { V5_LEVELS, V5_STATUSES } from '../../utils/urbanDelivery/catalog';
import { scenarioMatchesFilterV5, sortScenariosV5 } from '../../utils/urbanDelivery/filter';
import {
  drawCarV5Svg,
  renderGlyphByKey,
  renderOpsIconSvg,
} from '../../utils/urbanDelivery/svgRender';
import type {
  ExtraMetricDef,
  UrbanDeliveryCatalog,
  UrbanDeliveryScenario,
} from '../../utils/urbanDelivery/types';
import { computeScenarioGaps, effectiveRouteStatus } from '../../utils/urbanDelivery/validation';
import {
  CutInBadge,
  DwellRatioVisual,
  EvidenceBadge,
  FleetVisual,
  MetricsVisual,
  OperationsVisual,
  RouteVisual,
  TimelineVisual,
} from './ScenarioVisualParts';

export type ShowcaseTab = 'overview' | 'compare' | 'anatomy' | 'assets';
type CompareSubTab = 'ops' | 'fleet' | 'robovan' | 'evidence' | 'full';
type AssetSubTab = 'vehicles' | 'nodes' | 'parts' | 'packages' | 'tools';

interface ShowcaseViewsProps {
  tab: ShowcaseTab;
  scenarios: UrbanDeliveryScenario[];
  catalog: UrbanDeliveryCatalog;
  extra: ExtraMetricDef[];
  selectedScenarioId: string;
  onSelectScenario: (id: string) => void;
  onOpenAnatomy: (id: string) => void;
  onEditInWorkspace: (id: string) => void;
}

const SORT_OPTIONS = [
  { value: '', label: '默认排序' },
  { value: 'daily', label: '日均里程 ↓' },
  { value: 'trip', label: '单趟里程 ↓' },
  { value: 'radius', label: '配送半径 ↓' },
  { value: 'dwell', label: '停靠占比 ↓' },
  { value: 'vol', label: '容积利用率 ↓' },
  { value: 'payload', label: '载重利用率 ↓' },
];

const ShowcaseViews: React.FC<ShowcaseViewsProps> = ({
  tab,
  scenarios,
  catalog,
  extra,
  selectedScenarioId,
  onSelectScenario,
  onOpenAnatomy,
  onEditInWorkspace,
}) => {
  const [query, setQuery] = useState('');
  const [quality, setQuality] = useState('');
  const [status, setStatus] = useState('');
  const [vehicleTemplateId, setVehicleTemplateId] = useState('');
  const [partId, setPartId] = useState('');
  const [sortKey, setSortKey] = useState('');
  const [compareSub, setCompareSub] = useState<CompareSubTab>('ops');
  const [assetSub, setAssetSub] = useState<AssetSubTab>('vehicles');

  const hasFilters = Boolean(query || quality || status || vehicleTemplateId || partId || sortKey);

  const resetFilters = () => {
    setQuery('');
    setQuality('');
    setStatus('');
    setVehicleTemplateId('');
    setPartId('');
    setSortKey('');
  };

  const filtered = useMemo(() => {
    const matched = scenarios.filter((s) =>
      scenarioMatchesFilterV5(
        s,
        {
          query,
          quality,
          status,
          vehicleTemplateId,
          partId,
          hasGap: computeScenarioGaps(s, extra).length > 0,
        },
        catalog,
      ),
    );
    return sortScenariosV5(matched, sortKey);
  }, [scenarios, catalog, extra, query, quality, status, vehicleTemplateId, partId, sortKey]);

  const activeScenario = useMemo(
    () => scenarios.find((s) => s.id === selectedScenarioId) ?? scenarios[0] ?? null,
    [scenarios, selectedScenarioId],
  );

  const renderFilterBar = () => (
    <div className="ud-filter-bar">
      <div className="ud-filter-controls">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="搜索场景、节点或车型"
          width="md"
        />
        <Select
          value={quality}
          onChange={setQuality}
          style={{ width: 120 }}
          options={[
            { value: '', label: '全部证据' },
            ...V5_LEVELS.map((l) => ({ value: l, label: l })),
            { value: '有缺项', label: '有缺项' },
          ]}
        />
        <Select
          value={status}
          onChange={setStatus}
          style={{ width: 136 }}
          options={[
            { value: '', label: '全部切入条件' },
            ...V5_STATUSES.map((st) => ({ value: st, label: st })),
          ]}
        />
        <Select
          value={vehicleTemplateId}
          onChange={setVehicleTemplateId}
          style={{ width: 140 }}
          options={[
            { value: '', label: '全部车型' },
            ...catalog.vehicles.map((v) => ({ value: v.id, label: v.name })),
          ]}
        />
        <Select
          value={partId}
          onChange={setPartId}
          style={{ width: 126 }}
          options={[
            { value: '', label: '全部部件' },
            ...catalog.parts.map((p) => ({ value: p.id, label: p.name })),
          ]}
        />
        <Select
          value={sortKey}
          onChange={setSortKey}
          style={{ width: 126 }}
          options={SORT_OPTIONS}
        />
        {hasFilters && (
          <Button icon={<ReloadOutlined />} onClick={resetFilters}>
            重置
          </Button>
        )}
      </div>
      <span className="ud-muted tabular-nums">
        {filtered.length} / {scenarios.length} 个场景
      </span>
    </div>
  );

  const renderMatrixTable = (full: boolean) => {
    if (!filtered.length) {
      return (
        <div className="ud-panel">
          <Empty description="没有匹配的场景，请调整筛选条件" />
        </div>
      );
    }

    const rows: Array<{
      key: string;
      title: string;
      note: string;
      render: (s: UrbanDeliveryScenario) => React.ReactNode;
    }> = full
      ? [
          {
            key: 'boundary',
            title: '定义与边界',
            note: '链路与研究范围',
            render: (s) => (
              <div>
                <div className="text-1 font-medium">{s.tier || '待采集'}</div>
                <div className="ud-muted">{s.path || '—'}</div>
              </div>
            ),
          },
          {
            key: 'route',
            title: '运输链路',
            note: '节点、模式与回程',
            render: (s) => <RouteVisual scenario={s} catalog={catalog} compact={false} />,
          },
          {
            key: 'timeline',
            title: '作业时间',
            note: '0–24h（含跨午夜）',
            render: (s) => (
              <div>
                <TimelineVisual scenario={s} compact={false} />
                <div className="ud-muted mt-1">
                  {s.days !== null ? `${s.days} 天/周` : '待采集'} · {s.trips || '—'} · {s.shift || '—'}
                </div>
              </div>
            ),
          },
          {
            key: 'mileage',
            title: '日均里程',
            note: '下轨单趟 · 菱形半径',
            render: (s) => <MetricsVisual scenario={s} />,
          },
          {
            key: 'dwell',
            title: '行驶与停靠',
            note: '停靠 ≥ 60% 标橙',
            render: (s) => <DwellRatioVisual scenario={s} />,
          },
          {
            key: 'ops',
            title: '货物与作业',
            note: '货类、包装与工具',
            render: (s) => (
              <div>
                <OperationsVisual scenario={s} catalog={catalog} />
                {s.spec && <div className="ud-muted mt-1">规格：{s.spec}</div>}
                {s.temp && <div className="ud-muted">温区：{s.temp}</div>}
              </div>
            ),
          },
          {
            key: 'util',
            title: '容积与载重',
            note: '利用率与典型载货',
            render: (s) => (
              <div className="flex flex-col gap-1">
                <div>
                  <div className="ud-between">
                    <span className="ud-muted">容积</span>
                    <span className="ud-mono-num">{s.vol !== null ? `${s.vol}%` : '—'}</span>
                  </div>
                  <div className="ud-ratio-track">
                    <div className="ud-ratio-fill" style={{ width: `${s.vol ?? 0}%` }} />
                  </div>
                </div>
                <div>
                  <div className="ud-between">
                    <span className="ud-muted">载重</span>
                    <span className="ud-mono-num">{s.payload !== null ? `${s.payload}%` : '—'}</span>
                  </div>
                  <div className="ud-ratio-track">
                    <div className="ud-ratio-fill is-info" style={{ width: `${s.payload ?? 0}%` }} />
                  </div>
                </div>
                <div className="ud-muted">
                  {s.kind || '待采集'} · {s.tons || '—'}
                </div>
              </div>
            ),
          },
          {
            key: 'fleet',
            title: '现用车型',
            note: '全部用车组与部件',
            render: (s) => (
              <div>
                <FleetVisual scenario={s} catalog={catalog} compact={false} />
                {s.size && <div className="ud-muted mt-1">{s.size}</div>}
              </div>
            ),
          },
          {
            key: 'cutin',
            title: '无人车切入',
            note: '分段评估结果',
            render: (s) => (
              <div className="flex flex-col gap-1.5">
                {(s.routes || []).length > 0 ? (
                  s.routes.map((r) => (
                    <div key={r.id}>
                      <div className="font-medium text-1">
                        {r.from} → {r.to}
                      </div>
                      <CutInBadge status={effectiveRouteStatus(s, r)} />
                    </div>
                  ))
                ) : (
                  <CutInBadge status="待评估" />
                )}
              </div>
            ),
          },
        ]
      : [
          {
            key: 'route',
            title: '运输路径',
            note: '节点与回程示意',
            render: (s) => (
              <div>
                <div className="ud-muted mb-1">{s.tier || '待采集'}</div>
                <RouteVisual scenario={s} catalog={catalog} compact />
                <div className="ud-between mt-1">
                  <span className="font-medium text-1">{s.stopType || '待采集'}</span>
                  <span className="ud-muted">{s.back}</span>
                </div>
              </div>
            ),
          },
          {
            key: 'timeline',
            title: '作业时间',
            note: '行驶 / 等待 / 装卸 / 充电',
            render: (s) => <TimelineVisual scenario={s} compact />,
          },
          {
            key: 'mileage',
            title: '日均里程',
            note: '下轨单趟 · 菱形半径',
            render: (s) => <MetricsVisual scenario={s} />,
          },
          {
            key: 'dwell',
            title: '行驶与停靠',
            note: '停靠 ≥ 60% 标橙',
            render: (s) => <DwellRatioVisual scenario={s} />,
          },
          {
            key: 'fleet',
            title: '现用车型',
            note: '前 2 种画图 · 其余文字',
            render: (s) => <FleetVisual scenario={s} catalog={catalog} compact />,
          },
          {
            key: 'role',
            title: '装卸分工',
            note: '司机与场站职责',
            render: (s) => <span className="ud-sub">{s.role || '待采集'}</span>,
          },
          {
            key: 'cutin',
            title: '无人车切入',
            note: '按实际路段评估',
            render: (s) => (
              <div className="flex flex-col gap-1.5">
                {(s.routes || []).length > 0 ? (
                  s.routes.map((r) => (
                    <div key={r.id}>
                      <div className="font-medium text-1">
                        {r.from.replace(/^L[0-9/L]+\s+/, '')} → {r.to.replace(/^L[0-9/L]+\s+/, '')}
                      </div>
                      <CutInBadge status={effectiveRouteStatus(s, r)} />
                    </div>
                  ))
                ) : (
                  <CutInBadge status="待评估" />
                )}
              </div>
            ),
          },
        ];

    return (
      <div className="ud-sheet">
        <table
          className="ud-atlas-table"
          style={{ minWidth: 164 + filtered.length * 210 }}
        >
          <colgroup>
            <col style={{ width: 164 }} />
            {filtered.map((s) => (
              <col key={s.id} style={{ width: 210 }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th>
                <div className="text-caption text-brand font-semibold">
                  01 — {String(rows.length).padStart(2, '0')}
                </div>
                <div className="ud-scene-title">对比维度</div>
                <div className="ud-muted">点击场景标题看解剖</div>
              </th>
              {filtered.map((s, idx) => (
                <th key={s.id}>
                  <button
                    type="button"
                    className="ud-col-head-btn"
                    onClick={() => onOpenAnatomy(s.id)}
                  >
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="ud-chip ud-chip-brand tabular-nums">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <EvidenceBadge level={s.level} />
                    </div>
                    <div className="ud-scene-title">{s.name}</div>
                    <div className="ud-muted">{s.task || '定义待采集'}</div>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => (
              <tr key={row.key}>
                <td>
                  <div className="text-caption text-3 font-mono">
                    {String(idx + 1).padStart(2, '0')}
                  </div>
                  <div className="font-semibold text-1">{row.title}</div>
                  <div className="ud-muted">{row.note}</div>
                </td>
                {filtered.map((s) => (
                  <td key={s.id}>{row.render(s)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  if (tab === 'overview') {
    return (
      <>
        {renderFilterBar()}
        {renderMatrixTable(false)}
      </>
    );
  }

  if (tab === 'compare') {
    const opsCols: ColumnsType<UrbanDeliveryScenario> = [
      {
        title: '场景 / 证据',
        dataIndex: 'name',
        width: 160,
        fixed: 'left',
        render: (_, s) => (
          <div>
            <button
              type="button"
              className="ud-col-head-btn font-semibold text-1"
              onClick={() => onOpenAnatomy(s.id)}
            >
              {s.name}
            </button>
            <div className="mt-1">
              <EvidenceBadge level={s.level} />
            </div>
          </div>
        ),
      },
      {
        title: '典型作业时间',
        key: 'timeline',
        width: 220,
        render: (_, s) => <TimelineVisual scenario={s} compact />,
      },
      {
        title: '日均里程',
        key: 'daily',
        width: 180,
        render: (_, s) => <MetricsVisual scenario={s} />,
      },
      {
        title: '停靠占比',
        key: 'dwell',
        width: 170,
        render: (_, s) => <DwellRatioVisual scenario={s} />,
      },
      {
        title: '货物与作业',
        key: 'ops',
        width: 240,
        render: (_, s) => <OperationsVisual scenario={s} catalog={catalog} />,
      },
      {
        title: '机械化断层',
        dataIndex: 'cliff',
        width: 220,
        render: (val: string) => <span className="ud-sub">{val || '待采集'}</span>,
      },
    ];

    const fleetCols: ColumnsType<UrbanDeliveryScenario> = [
      {
        title: '场景 / 证据',
        dataIndex: 'name',
        width: 160,
        fixed: 'left',
        render: (_, s) => (
          <div>
            <div className="font-semibold text-1">{s.name}</div>
            <div className="mt-1">
              <EvidenceBadge level={s.level} />
            </div>
          </div>
        ),
      },
      {
        title: '四维工程约束',
        key: 'constraints',
        width: 220,
        render: (_, s) => (
          <div className="flex flex-col gap-1">
            {s.c1 && <div className="ud-sub">路径：{s.c1}</div>}
            {s.c2 && <div className="ud-sub">节律：{s.c2}</div>}
            {s.c3 && <div className="ud-sub">货态：{s.c3}</div>}
            {s.c4 && <div className="ud-sub">装卸：{s.c4}</div>}
          </div>
        ),
      },
      {
        title: '现用车型与混用比例',
        key: 'fleet',
        width: 340,
        render: (_, s) => (
          <div>
            <FleetVisual scenario={s} catalog={catalog} compact={false} />
            {s.size && <div className="ud-muted mt-1">{s.size}</div>}
          </div>
        ),
      },
      {
        title: '货箱与温控',
        key: 'box',
        width: 220,
        render: (_, s) => (
          <div className="flex flex-col gap-1">
            <div className="ud-sub">{s.module || '—'}</div>
            <div className="ud-muted">{s.doors || '—'}</div>
            <div className="ud-muted">{s.thermal || '—'}</div>
          </div>
        ),
      },
      {
        title: '三电与底盘',
        key: 'powertrain',
        width: 220,
        render: (_, s) => (
          <div className="flex flex-col gap-1">
            <div className="ud-sub">{s.battery || '—'}</div>
            <div className="ud-muted">{s.rhythm || '—'}</div>
            <div className="ud-muted">{s.tuning || '—'}</div>
          </div>
        ),
      },
    ];

    interface RobovanRow {
      key: string;
      scenario: UrbanDeliveryScenario;
      from: string;
      to: string;
      vehicle: string;
      status: string;
      title: string;
      detail: string;
    }

    const robovanRows: RobovanRow[] = filtered.flatMap((s) =>
      (s.routes.length ? s.routes : [{ id: `${s.id}-none`, from: '待定', to: '待定', vehicle: '', status: '待评估', title: '', detail: '' }])
        .filter((r) => !status || effectiveRouteStatus(s, r) === status)
        .map((r) => ({
          key: `${s.id}-${r.id}`,
          scenario: s,
          from: r.from,
          to: r.to,
          vehicle: r.vehicle,
          status: effectiveRouteStatus(s, r),
          title: r.title,
          detail: r.detail,
        })),
    );

    const robovanCols: ColumnsType<RobovanRow> = [
      {
        title: '场景',
        key: 'scene',
        width: 150,
        render: (_, r) => (
          <div>
            <div className="font-semibold text-1">{r.scenario.name}</div>
            <EvidenceBadge level={r.scenario.level} />
          </div>
        ),
      },
      {
        title: '运输段 / 现用运力',
        key: 'seg',
        width: 220,
        render: (_, r) => (
          <div>
            <div className="font-medium text-1">
              {r.from} → {r.to}
            </div>
            <div className="ud-muted">{r.vehicle || '—'}</div>
          </div>
        ),
      },
      {
        title: '切入条件',
        key: 'status',
        width: 140,
        render: (_, r) => <CutInBadge status={r.status} />,
      },
      {
        title: '候选方案',
        dataIndex: 'title',
        width: 200,
        render: (val: string) => <span className="ud-sub">{val || '待采集'}</span>,
      },
      {
        title: '依据与限制',
        key: 'detail',
        width: 260,
        render: (_, r) => (
          <div>
            <div className="ud-sub">{r.detail || '待采集'}</div>
            {r.scenario.gap && (
              <div className="ud-chip ud-chip-warning mt-1 whitespace-normal">
                {r.scenario.gap}
              </div>
            )}
          </div>
        ),
      },
    ];

    const evidenceCols: ColumnsType<UrbanDeliveryScenario> = [
      {
        title: '场景',
        dataIndex: 'name',
        width: 150,
        render: (_, s) => (
          <div>
            <div className="font-semibold text-1">{s.name}</div>
            <EvidenceBadge level={s.level} />
          </div>
        ),
      },
      {
        title: '评级依据',
        dataIndex: 'source',
        width: 240,
        render: (val: string) => <span className="ud-sub">{val || '待采集'}</span>,
      },
      {
        title: '项目案例',
        key: 'cases',
        width: 300,
        render: (_, s) =>
          s.cases.length ? (
            <div className="flex flex-col gap-1.5">
              {s.cases.map((c) => (
                <div key={c.id}>
                  <div className="font-medium text-1 text-caption">{c.caseId}</div>
                  <div className="ud-muted">{c.insight}</div>
                </div>
              ))}
            </div>
          ) : (
            <span className="ud-muted">待采集</span>
          ),
      },
      {
        title: '待核实缺口',
        key: 'gaps',
        width: 240,
        render: (_, s) => {
          const list = computeScenarioGaps(s, extra);
          return (
            <span className="ud-muted">{list.length ? list.join('；') : '无已记录缺项'}</span>
          );
        },
      },
    ];

    return (
      <>
        {renderFilterBar()}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <Segmented
            value={compareSub}
            onChange={(val) => setCompareSub(val as CompareSubTab)}
            options={[
              { value: 'ops', label: '运营特征' },
              { value: 'fleet', label: '现用车型与约束' },
              { value: 'robovan', label: '无人车切入分段' },
              { value: 'evidence', label: '证据与缺口' },
              { value: 'full', label: '全维度矩阵' },
            ]}
          />
        </div>
        {compareSub === 'full' ? (
          renderMatrixTable(true)
        ) : compareSub === 'ops' ? (
          <div className="ud-sheet">
            <Table
              rowKey="id"
              dataSource={filtered}
              columns={opsCols}
              scroll={{ x: 1120 }}
              pagination={compactPagination()}
            />
          </div>
        ) : compareSub === 'fleet' ? (
          <div className="ud-sheet">
            <Table
              rowKey="id"
              dataSource={filtered}
              columns={fleetCols}
              scroll={{ x: 1160 }}
              pagination={compactPagination()}
            />
          </div>
        ) : compareSub === 'robovan' ? (
          <div className="ud-sheet">
            <Table
              rowKey="key"
              dataSource={robovanRows}
              columns={robovanCols}
              scroll={{ x: 970 }}
              pagination={compactPagination()}
            />
          </div>
        ) : (
          <div className="ud-sheet">
            <Table
              rowKey="id"
              dataSource={filtered}
              columns={evidenceCols}
              scroll={{ x: 930 }}
              pagination={compactPagination()}
            />
          </div>
        )}
      </>
    );
  }

  if (tab === 'anatomy') {
    if (!activeScenario) {
      return (
        <div className="ud-panel">
          <Empty description="暂无可解剖的场景" />
        </div>
      );
    }

    const gaps = computeScenarioGaps(activeScenario, extra);
    return (
      <>
        <div className="ud-filter-bar">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="ud-muted">选择场景</span>
            <Select
              value={activeScenario.id}
              onChange={onSelectScenario}
              style={{ width: 220 }}
              options={scenarios.map((s, idx) => ({
                value: s.id,
                label: `${String(idx + 1).padStart(2, '0')} · ${s.name}`,
              }))}
            />
            <EvidenceBadge level={activeScenario.level} />
            <span className="ud-sub">{activeScenario.tier}</span>
          </div>
          <Button icon={<EditOutlined />} onClick={() => onEditInWorkspace(activeScenario.id)}>
            在工作区编辑
          </Button>
        </div>

        <div className="ud-panel">
          <div className="text-section font-semibold text-1">{activeScenario.name}</div>
          <div className="ud-sub">{activeScenario.task || '定义待采集'}</div>
          {activeScenario.note && <div className="ud-muted">{activeScenario.note}</div>}
          {activeScenario.gap && (
            <div className="ud-chip ud-chip-warning whitespace-normal self-start">
              {activeScenario.gap}
            </div>
          )}
        </div>

        <div className="ud-anatomy-grid">
          <div className="ud-panel">
            <div className="ud-panel-title">
              <span>01 运输链路与无人车切入</span>
              <span className="ud-muted">{activeScenario.segments.length} 段</span>
            </div>
            <RouteVisual scenario={activeScenario} catalog={catalog} compact={false} />
            <div className="flex flex-col gap-1.5 mt-2">
              {activeScenario.routes.map((r) => (
                <div key={r.id} className="ud-ws-item">
                  <div className="ud-between">
                    <span className="font-medium text-1 text-caption">
                      {r.from} → {r.to}
                    </span>
                    <CutInBadge status={effectiveRouteStatus(activeScenario, r)} />
                  </div>
                  {r.title && <div className="ud-sub">{r.title}</div>}
                  {r.detail && <div className="ud-muted">{r.detail}</div>}
                </div>
              ))}
            </div>
          </div>

          <div className="ud-panel">
            <div className="ud-panel-title">
              <span>02 现用车型与运力构成</span>
              <span className="ud-muted">{activeScenario.fleetGroupsV5.length} 组</span>
            </div>
            <FleetVisual scenario={activeScenario} catalog={catalog} compact={false} />
            <Descriptions column={1} size="small" className="mt-2">
              <Descriptions.Item label="切换条件">{activeScenario.rule || '待采集'}</Descriptions.Item>
              <Descriptions.Item label="运力归属">{activeScenario.owner || '待采集'}</Descriptions.Item>
              <Descriptions.Item label="货箱模数">{activeScenario.module || '待采集'}</Descriptions.Item>
              <Descriptions.Item label="三电与底盘">
                {[activeScenario.battery, activeScenario.rhythm, activeScenario.tuning]
                  .filter(Boolean)
                  .join(' · ') || '待采集'}
              </Descriptions.Item>
            </Descriptions>
          </div>

          <div className="ud-panel">
            <div className="ud-panel-title">
              <span>03 货物包装与装卸接力</span>
            </div>
            <OperationsVisual scenario={activeScenario} catalog={catalog} />
            <Descriptions column={1} size="small" className="mt-2">
              <Descriptions.Item label="单件规格">{activeScenario.spec || '待采集'}</Descriptions.Item>
              <Descriptions.Item label="温区要求">{activeScenario.temp || '待采集'}</Descriptions.Item>
              <Descriptions.Item label="机械化断层">{activeScenario.cliff || '待采集'}</Descriptions.Item>
            </Descriptions>
          </div>

          <div className="ud-panel">
            <div className="ud-panel-title">
              <span>04 作业节律、里程与利用率</span>
            </div>
            <TimelineVisual scenario={activeScenario} compact={false} />
            <div className="mt-2">
              <MetricsVisual scenario={activeScenario} />
            </div>
            <div className="mt-2">
              <DwellRatioVisual scenario={activeScenario} />
            </div>
            <div className="ud-muted mt-1">
              容积 {activeScenario.vol ?? '—'}% · 载重 {activeScenario.payload ?? '—'}% · {activeScenario.tons || '—'} ·{' '}
              {activeScenario.charge || '补能空档待采集'}
            </div>
          </div>

          <div className="ud-panel">
            <div className="ud-panel-title">
              <span>05 工程约束与无人车硬要求</span>
            </div>
            <div className="flex flex-col gap-1">
              <div className="ud-sub">路径与场地：{activeScenario.c1 || '待采集'}</div>
              <div className="ud-sub">节律与补能：{activeScenario.c2 || '待采集'}</div>
              <div className="ud-sub">货态与承载：{activeScenario.c3 || '待采集'}</div>
              <div className="ud-sub">装卸与交接：{activeScenario.c4 || '待采集'}</div>
            </div>
            <div className="ud-ws-item mt-2">
              <div className="text-caption font-semibold text-1">候选要求</div>
              <div className="ud-sub whitespace-pre-line">
                {activeScenario.requirements || '待采集'}
              </div>
            </div>
          </div>

          <div className="ud-panel">
            <div className="ud-panel-title">
              <span>06 证据来源、案例与缺口</span>
            </div>
            <div className="ud-sub">{activeScenario.source || '待采集'}</div>
            {activeScenario.cases.map((c) => (
              <div key={c.id} className="ud-ws-item">
                <div className="ud-between">
                  <span className="font-medium text-1 text-caption">{c.caseId}</span>
                  <EvidenceBadge level={c.confidence} />
                </div>
                <div className="ud-muted">
                  {c.region} · {c.scale}
                </div>
                <div className="ud-sub">{c.insight}</div>
              </div>
            ))}
            <div className="ud-muted">
              待核实项：{gaps.length ? gaps.join('；') : '无已记录缺项'}
            </div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="ud-filter-bar">
        <Segmented
          value={assetSub}
          onChange={(val) => setAssetSub(val as AssetSubTab)}
          options={[
            { value: 'vehicles', label: `车型模板 ${catalog.vehicles.length}` },
            { value: 'nodes', label: `节点图元 ${catalog.nodes.length}` },
            { value: 'parts', label: `挂载部件 ${catalog.parts.length}` },
            { value: 'packages', label: `包装图标 ${catalog.packages.length}` },
            { value: 'tools', label: `装卸工具 ${catalog.handlingTools.length}` },
          ]}
        />
        <span className="ud-muted">标准库 v{catalog.version}</span>
      </div>

      {assetSub === 'vehicles' && (
        <div className="ud-asset-grid">
          {catalog.vehicles.map((v) => {
            const svg = drawCarV5Svg(
              {
                id: v.id,
                templateId: v.id,
                customName: '',
                bodyOverride: '',
                lengthM: v.lengthM,
                lengthType: v.lengthType,
                parts: v.defaultParts,
                customParts: [],
              },
              catalog,
            );
            return (
              <div key={v.id} className="ud-asset-card">
                <div
                  className="ud-asset-preview"
                  dangerouslySetInnerHTML={{ __html: svg }}
                />
                <div className="font-semibold text-1">{v.name}</div>
                <span className="ud-chip ud-chip-brand self-start font-mono">{v.id}</span>
                <div className="ud-muted">
                  {v.body} · {v.lengthM !== null ? `${v.lengthM}m` : '按显示宽'}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {assetSub === 'nodes' && (
        <div className="ud-asset-grid">
          {catalog.nodes.map((n) => {
            const glyph = NODE_GLYPHS[n.icon] ? n.icon : 'custom';
            const svg = `<svg viewBox="0 0 48 32" aria-label="${n.name}">${renderGlyphByKey(glyph, 24, 16)}</svg>`;
            return (
              <div key={n.id} className="ud-asset-card">
                <div className="ud-asset-preview" dangerouslySetInnerHTML={{ __html: svg }} />
                <div className="font-semibold text-1">{n.name}</div>
                <span className="ud-chip ud-chip-brand self-start font-mono">{n.id}</span>
                <div className="ud-muted">图元：{glyph}</div>
              </div>
            );
          })}
        </div>
      )}

      {assetSub === 'parts' && (
        <div className="ud-asset-grid">
          {catalog.parts.map((p) => (
            <div key={p.id} className="ud-asset-card">
              <div className="font-semibold text-1">{p.name}</div>
              <span className="ud-chip ud-chip-brand self-start font-mono">{p.id}</span>
              <div className="ud-muted">
                关键词：{p.keyword} · 锚点：{p.anchor}
              </div>
            </div>
          ))}
        </div>
      )}

      {assetSub === 'packages' && (
        <div className="ud-asset-grid">
          {catalog.packages.map((p) => (
            <div key={p.id} className="ud-asset-card">
              <div
                className="ud-asset-preview text-brand"
                dangerouslySetInnerHTML={{ __html: renderOpsIconSvg(p.icon) }}
              />
              <div className="font-semibold text-1">{p.name}</div>
              <span className="ud-chip ud-chip-brand self-start font-mono">{p.id}</span>
            </div>
          ))}
        </div>
      )}

      {assetSub === 'tools' && (
        <div className="ud-asset-grid">
          {catalog.handlingTools.map((t) => (
            <div key={t.id} className="ud-asset-card">
              <div
                className="ud-asset-preview text-brand"
                dangerouslySetInnerHTML={{ __html: renderOpsIconSvg(t.icon) }}
              />
              <div className="font-semibold text-1">{t.name}</div>
              <span className="ud-chip ud-chip-brand self-start font-mono">{t.id}</span>
            </div>
          ))}
        </div>
      )}
    </>
  );
};

export default ShowcaseViews;
