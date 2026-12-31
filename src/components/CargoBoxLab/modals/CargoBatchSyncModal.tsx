import { useMemo, useState } from 'react';
import { Button, Checkbox, Empty, Modal, Segmented, Select, Space, Switch } from 'antd';
import {
  BATCH_SYNC_FIELD_OPTIONS,
  CARGO_PARAM_GROUPS,
  previewBatchSync,
  type BatchSyncFieldKey,
  type BatchSyncSelection,
  type CargoParamGroup,
  type CargoProject,
  type CargoScheme,
} from '../../../utils/cargoBox';

interface CargoBatchSyncModalProps {
  open: boolean;
  projects: CargoProject[];
  schemes: CargoScheme[];
  activeProjectId: string;
  defaultSourceSchemeId: string;
  onClose: () => void;
  onConfirm: (payload: {
    sourceSchemeId: string;
    targetIds: string[];
    selection: BatchSyncSelection;
    respectLocked: boolean;
  }) => void;
}

export function CargoBatchSyncModal({
  open,
  projects,
  schemes,
  activeProjectId,
  defaultSourceSchemeId,
  onClose,
  onConfirm,
}: CargoBatchSyncModalProps) {
  const [sourceSchemeId, setSourceSchemeId] = useState(defaultSourceSchemeId);
  const [mode, setMode] = useState<'groups' | 'fields'>('fields');
  const [selectedGroups, setSelectedGroups] = useState<CargoParamGroup[]>(['box']);
  const [selectedFields, setSelectedFields] = useState<BatchSyncFieldKey[]>(['box.floorHeightMm']);
  const [respectLocked, setRespectLocked] = useState(true);
  const [targetIds, setTargetIds] = useState<string[]>(() =>
    schemes.filter((s) => s.id !== defaultSourceSchemeId).map((s) => s.id),
  );

  const projectsById = useMemo(
    () => Object.fromEntries(projects.map((p) => [p.id, p.name])),
    [projects],
  );

  const sourceScheme = useMemo(
    () => schemes.find((s) => s.id === sourceSchemeId) ?? schemes[0],
    [schemes, sourceSchemeId],
  );

  const groupedSchemeOptions = useMemo(
    () =>
      projects
        .map((p) => ({
          label: p.name,
          options: schemes
            .filter((s) => s.projectId === p.id)
            .map((s) => ({ label: s.name, value: s.id })),
        }))
        .filter((g) => g.options.length > 0),
    [projects, schemes],
  );

  const targetCandidates = useMemo(
    () => schemes.filter((s) => s.id !== sourceScheme?.id),
    [schemes, sourceScheme?.id],
  );

  const selection: BatchSyncSelection = useMemo(
    () => ({
      mode,
      groups: selectedGroups,
      fields: selectedFields,
    }),
    [mode, selectedGroups, selectedFields],
  );

  const previewRows = useMemo(() => {
    if (!sourceScheme) return [];
    const chosen = targetCandidates.filter((s) => targetIds.includes(s.id));
    return previewBatchSync(sourceScheme, chosen, projectsById, selection, { respectLocked });
  }, [sourceScheme, targetCandidates, targetIds, projectsById, selection, respectLocked]);

  const effectiveCount = useMemo(
    () => previewRows.filter((r) => r.result.changedFields.length > 0).length,
    [previewRows],
  );

  const totalSkippedLocked = useMemo(
    () => previewRows.reduce((sum, r) => sum + r.result.skippedLockedFields.length, 0),
    [previewRows],
  );

  const handleConfirm = () => {
    if (!sourceScheme || effectiveCount === 0) return;
    onConfirm({
      sourceSchemeId: sourceScheme.id,
      targetIds: previewRows
        .filter((r) => r.result.changedFields.length > 0)
        .map((r) => r.targetSchemeId),
      selection,
      respectLocked,
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      title="批量同步参数到其他方案（支持跨项目）"
      okText={effectiveCount > 0 ? `同步 ${effectiveCount} 个方案` : '无可同步项'}
      cancelText="取消"
      okButtonProps={{ disabled: effectiveCount === 0 }}
      onOk={handleConfirm}
      onCancel={onClose}
      destroyOnHidden
      width={680}
    >
      <div className="flex flex-col gap-3 py-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-[240px]">
            <span className="text-caption font-medium text-2 whitespace-nowrap">来源方案</span>
            <Select
              className="flex-1"
              aria-label="来源方案"
              value={sourceScheme?.id}
              onChange={(val) => {
                setSourceSchemeId(val);
                setTargetIds((prev) => prev.filter((id) => id !== val));
              }}
              options={groupedSchemeOptions}
            />
          </div>

          <label className="flex items-center gap-1.5 text-caption">
            <span className="text-2">保护目标方案已锁死（🔒）参数</span>
            <Switch size="small" checked={respectLocked} onChange={setRespectLocked} />
          </label>
        </div>

        <div className="flex flex-col gap-2 rounded-md border border-line bg-surface-2 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-caption font-medium text-2">同步范围</span>
            <Segmented
              size="small"
              aria-label="同步范围模式"
              value={mode}
              onChange={(v) => setMode(v as 'groups' | 'fields')}
              options={[
                { label: '按关键字段同步', value: 'fields' },
                { label: '按模块同步', value: 'groups' },
              ]}
            />
          </div>

          {mode === 'groups' ? (
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {CARGO_PARAM_GROUPS.map((g) => (
                <Checkbox
                  key={g.key}
                  checked={selectedGroups.includes(g.key)}
                  onChange={(e) =>
                    setSelectedGroups((prev) =>
                      e.target.checked ? [...prev, g.key] : prev.filter((k) => k !== g.key),
                    )
                  }
                >
                  <span className="text-caption text-1">{g.label}</span>
                </Checkbox>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {BATCH_SYNC_FIELD_OPTIONS.map((f) => (
                <Checkbox
                  key={f.key}
                  checked={selectedFields.includes(f.key)}
                  onChange={(e) =>
                    setSelectedFields((prev) =>
                      e.target.checked ? [...prev, f.key] : prev.filter((k) => k !== f.key),
                    )
                  }
                >
                  <span className="text-caption text-1">{f.label}</span>
                </Checkbox>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-caption font-medium text-2">
              目标方案（已选 {targetIds.length} / {targetCandidates.length}）
            </span>
            <Space size={4}>
              <Button
                size="small"
                onClick={() =>
                  setTargetIds(
                    targetCandidates
                      .filter((s) => s.projectId === activeProjectId)
                      .map((s) => s.id),
                  )
                }
              >
                选当前项目
              </Button>
              <Button
                size="small"
                onClick={() => setTargetIds(targetCandidates.map((s) => s.id))}
              >
                选全部项目
              </Button>
              <Button size="small" onClick={() => setTargetIds([])}>
                清空
              </Button>
            </Space>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-1 max-h-[112px] overflow-y-auto rounded-md border border-line p-2 bg-surface-1">
            {targetCandidates.length === 0 ? (
              <span className="text-caption text-3">暂无其他方案可同步</span>
            ) : (
              targetCandidates.map((s) => (
                <Checkbox
                  key={s.id}
                  checked={targetIds.includes(s.id)}
                  onChange={(e) =>
                    setTargetIds((prev) =>
                      e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id),
                    )
                  }
                >
                  <span className="text-caption text-1">
                    {s.name}
                    <span className="text-3"> · {projectsById[s.projectId] ?? '未分组'}</span>
                  </span>
                </Checkbox>
              ))
            )}
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-caption">
            <span className="font-medium text-2">差异预览（旧值 → 新值）</span>
            {totalSkippedLocked > 0 && (
              <span className="cargo-batch-sync-locked-note">
                已按 🔒 锁死规则跳过 {totalSkippedLocked} 项
              </span>
            )}
          </div>
          <div className="cargo-batch-sync-preview">
            {previewRows.length === 0 ? (
              <div className="py-5">
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="请勾选目标方案查看差异预览" />
              </div>
            ) : (
              <table className="w-full text-caption">
                <thead>
                  <tr className="border-b border-line text-3">
                    <th className="text-left py-1.5 px-2.5 font-medium whitespace-nowrap">项目 / 方案</th>
                    <th className="text-left py-1.5 px-2.5 font-medium">变更内容</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row) => (
                    <tr key={row.targetSchemeId} className="border-b border-line/60 align-top">
                      <td className="py-1.5 px-2.5 whitespace-nowrap text-1">
                        <span className="text-3">{row.projectName} / </span>
                        {row.targetName}
                      </td>
                      <td className="py-1.5 px-2.5">
                        {row.result.changedFields.length === 0 &&
                        row.result.skippedLockedFields.length === 0 ? (
                          <span className="text-3">无差异（已一致）</span>
                        ) : (
                          <div className="flex flex-col gap-1">
                            {row.result.changedFields.map((diff) => (
                              <div key={diff.key} className="text-1 tabular-nums">
                                <span className="text-2">{diff.label}：</span>
                                <span className="text-3">{diff.oldValue}</span>
                                <span className="mx-1 text-3">→</span>
                                <span className="text-brand font-medium">{diff.newValue}</span>
                              </div>
                            ))}
                            {row.result.skippedLockedFields.map((skip) => (
                              <div key={skip.key} className="cargo-batch-sync-locked-note">
                                跳过锁死 {skip.label}：保留 {skip.lockedValue}（来值 {skip.incomingValue}）
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
