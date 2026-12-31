// 多方案研发对齐表（供「容积测算」与「对比」模式共用）
// 输出与截图一致的优先级 + 说明 + 基准差值（+20 / +58）+ 容积算式 + 合规状态，一键复制 Markdown / Excel TSV。

import { useMemo, useState } from 'react';
import { Button, Checkbox, Select, Space, message } from 'antd';
import { CopyOutlined } from '@ant-design/icons';
import StatusDot from '../common/StatusDot';
import {
  buildAlignmentTable,
  formatAlignmentMarkdown,
  formatAlignmentTsv,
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

  const effectiveIds = selectedIds ?? localSelectedIds;
  const visibleSchemes = useMemo(() => {
    const picked = schemes.filter((s) => effectiveIds.includes(s.id)).slice(0, 4);
    return picked.length > 0 ? picked : schemes.slice(0, 3);
  }, [schemes, effectiveIds]);

  const effectiveRefId = visibleSchemes.some((s) => s.id === refId)
    ? refId
    : visibleSchemes[0]?.id;

  const table = useMemo(
    () => buildAlignmentTable(visibleSchemes, effectiveRefId),
    [visibleSchemes, effectiveRefId],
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

  return (
    <div className="rounded-lg border border-line bg-surface-2 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Space size={8} wrap>
          <span className="text-caption font-semibold text-1">{title}</span>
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
              <th className="text-left py-1.5 pr-2 font-medium whitespace-nowrap">优先级</th>
              <th className="text-left py-1.5 pr-2 font-medium">产品优先级说明</th>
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
            {table.rows.map((row) => (
              <tr key={row.key} className="border-b border-line/60">
                <td className="py-1.5 pr-2 whitespace-nowrap">
                  {row.priority !== 'none' ? (
                    <span className="px-1.5 py-0.5 rounded bg-surface-3 text-2 font-medium">
                      {row.priority}
                    </span>
                  ) : (
                    <span className="text-3">/</span>
                  )}
                </td>
                <td className="py-1.5 pr-2 text-2 max-w-[220px]">{row.priorityNote || '/'}</td>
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
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
