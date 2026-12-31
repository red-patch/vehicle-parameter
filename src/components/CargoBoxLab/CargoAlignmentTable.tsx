// 多方案研发对齐表（供「容积测算」与「对比」模式共用）
// 去掉无价值优先级列，改为「序号」；支持「按物理堆叠」与「按对象分类」两种排列逻辑，一键复制 Markdown / Excel TSV。

import { Fragment, useMemo, useState } from 'react';
import { Button, Checkbox, Segmented, Select, Space, message } from 'antd';
import { CopyOutlined } from '@ant-design/icons';
import StatusDot from '../common/StatusDot';
import {
  buildAlignmentTable,
  formatAlignmentMarkdown,
  formatAlignmentTsv,
  type AlignmentOrderMode,
  type CargoScheme,
} from '../../utils/cargoBox';

interface CargoAlignmentTableProps {
  schemes: CargoScheme[];
  selectedIds?: string[];
  onSelectedIdsChange?: (ids: string[]) => void;
  title?: string;
}

export function CargoAlignmentTable({
  schemes,
  selectedIds,
  onSelectedIdsChange,
  title = '多方案研发对齐表',
}: CargoAlignmentTableProps) {
  const [localSelectedIds, setLocalSelectedIds] = useState<string[]>(() =>
    schemes.slice(0, 4).map((s) => s.id),
  );
  const [refId, setRefId] = useState<string | undefined>(schemes[0]?.id);
  const [orderMode, setOrderMode] = useState<AlignmentOrderMode>('physical_stack');

  const effectiveIds = selectedIds ?? localSelectedIds;
  const visibleSchemes = useMemo(() => {
    const picked = schemes.filter((s) => effectiveIds.includes(s.id)).slice(0, 4);
    return picked.length > 0 ? picked : schemes.slice(0, 3);
  }, [schemes, effectiveIds]);

  const effectiveRefId = visibleSchemes.some((s) => s.id === refId)
    ? refId
    : visibleSchemes[0]?.id;

  const table = useMemo(
    () => buildAlignmentTable(visibleSchemes, effectiveRefId, orderMode),
    [visibleSchemes, effectiveRefId, orderMode],
  );

  const handleToggleScheme = (id: string, checked: boolean) => {
    const next = checked
      ? [...new Set([...effectiveIds, id])].slice(0, 4)
      : effectiveIds.filter((item) => item !== id);
    if (onSelectedIdsChange) onSelectedIdsChange(next);
    else setLocalSelectedIds(next);
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      message.success(`已复制${label}，可直接粘贴`);
    } catch {
      message.warning('无法访问剪贴板');
    }
  };

  const totalColSpan = 3 + table.columns.length;

  return (
    <div className="rounded-lg border border-line bg-surface-2 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Space size={8} wrap>
          <span className="text-caption font-semibold text-1">{title}</span>
          <Segmented
            size="small"
            aria-label="排列逻辑"
            value={orderMode}
            onChange={(v) => setOrderMode(v as AlignmentOrderMode)}
            options={[
              { label: '按物理堆叠', value: 'physical_stack' },
              { label: '按对象分类', value: 'by_object' },
            ]}
          />
          <span className="text-caption text-3">基准方案</span>
          <Select
            size="small"
            className="w-[170px]"
            value={effectiveRefId}
            onChange={setRefId}
            options={visibleSchemes.map((s) => ({ label: s.name, value: s.id }))}
            aria-label="基准方案"
          />
        </Space>
        <Space size={6} wrap>
          <Button
            size="small"
            icon={<CopyOutlined />}
            onClick={() => copyText(formatAlignmentMarkdown(table), ' Markdown 表格')}
          >
            复制 Markdown
          </Button>
          <Button
            size="small"
            icon={<CopyOutlined />}
            onClick={() => copyText(formatAlignmentTsv(table), ' Excel (TSV) 表格')}
          >
            复制 Excel
          </Button>
        </Space>
      </div>

      {schemes.length > 1 && (
        <div className="flex flex-wrap items-center gap-3 text-caption">
          <span className="text-3">参与对比（最多 4 个）：</span>
          {schemes.map((s) => (
            <Checkbox
              key={s.id}
              checked={visibleSchemes.some((v) => v.id === s.id)}
              onChange={(e) => handleToggleScheme(s.id, e.target.checked)}
            >
              <span className="text-caption">{s.name}</span>
            </Checkbox>
          ))}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-caption border-collapse">
          <thead>
            <tr className="border-b border-line text-3">
              <th className="text-left py-1.5 pr-2 font-medium whitespace-nowrap w-[44px]">序号</th>
              <th className="text-left py-1.5 pr-2 font-medium whitespace-nowrap">尺寸项</th>
              {table.columns.map((col) => (
                <th key={col.schemeId} className="text-right py-1.5 px-2 font-medium">
                  <div className="text-1">
                    {col.name}
                    {col.isReference ? '（基准）' : ''}
                  </div>
                  <div className="font-normal text-3 tabular-nums">{col.subtitle}</div>
                </th>
              ))}
              <th className="text-left py-1.5 pl-2 font-medium">说明</th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, rowIdx) => {
              const prevGroup = rowIdx > 0 ? table.rows[rowIdx - 1].objectGroup : null;
              const showGroupHeader =
                orderMode === 'by_object' &&
                row.objectGroup !== 'summary' &&
                row.objectGroup !== prevGroup;
              return (
                <Fragment key={row.key}>
                  {showGroupHeader && (
                    <tr className="border-b border-line bg-surface-3/60">
                      <td
                        colSpan={totalColSpan}
                        className="py-1 px-2 text-caption font-semibold text-2"
                      >
                        {row.objectGroupLabel}
                      </td>
                    </tr>
                  )}
                  <tr className="border-b border-line/60">
                    <td className="py-1.5 pr-2 text-3 tabular-nums whitespace-nowrap">
                      {row.orderIndex !== null ? row.orderIndex : '—'}
                    </td>
                    <td className="py-1.5 pr-2 text-1 whitespace-nowrap font-medium">
                      {row.label}
                      {row.unit ? <span className="text-3 font-normal"> ({row.unit})</span> : null}
                    </td>
                    {row.cells.map((cell) => (
                      <td
                        key={cell.schemeId}
                        className={`py-1.5 px-2 text-right tabular-nums align-top ${
                          cell.status === 'fail'
                            ? 'text-danger font-medium'
                            : cell.isUncertain
                              ? 'text-warning-text font-medium'
                              : cell.isLocked
                                ? 'text-brand font-medium'
                                : 'text-1'
                        }`}
                      >
                        {row.key === 'overallStatus' ? (
                          <StatusDot
                            tone={
                              cell.status === 'pass'
                                ? 'success'
                                : cell.status === 'fail'
                                  ? 'danger'
                                  : 'neutral'
                            }
                          >
                            {cell.valueText}
                          </StatusDot>
                        ) : (
                          <>
                            <div>
                              {!cell.isUncertain && cell.isAffectedByUncertain ? '~' : ''}
                              {cell.valueText}
                              {cell.isLocked && <span className="cargo-locked-tag">锁死</span>}
                              {cell.isUncertain && <span className="cargo-uncertain-tag">待定</span>}
                            </div>
                            {cell.formulaNote && (
                              <div className="text-3 font-normal">{cell.formulaNote}</div>
                            )}
                          </>
                        )}
                      </td>
                    ))}
                    <td className="py-1.5 pl-2 text-3 max-w-[200px]">{row.remark}</td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
