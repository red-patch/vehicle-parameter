import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Modal, Popconfirm, Segmented, message } from 'antd';
import {
  ApartmentOutlined,
  EyeOutlined,
  ImportOutlined,
  RocketOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import ExportActionButton from '../common/ExportActionButton';
import { useVehicleStore } from '../../store/vehicleStore';
import { saveExportedFile } from '../../utils/adasScenario/exportUtils';
import { v5Clone } from '../../utils/urbanDelivery/catalog';
import {
  cloneScenarioVariant,
  computeDatasetDiff,
  createEmptyScenarioV5,
  migrateDatasetToV5,
  syncLegacyProjections,
} from '../../utils/urbanDelivery/migration';
import { buildOfflineShowcaseHtml } from '../../utils/urbanDelivery/offlineExport';
import {
  createInitialStoreState,
  loadUrbanDeliveryStoreFromDisk,
  loadUrbanDeliveryStoreFromLocal,
  saveUrbanDeliveryStoreToDisk,
  saveUrbanDeliveryStoreToLocal,
} from '../../utils/urbanDelivery/storage';
import type {
  DatasetDiffEntry,
  UrbanDeliveryCatalog,
  UrbanDeliveryDataset,
  UrbanDeliveryScenario,
  UrbanDeliveryStoreState,
} from '../../utils/urbanDelivery/types';
import { checkV5, computeScenarioGaps } from '../../utils/urbanDelivery/validation';
import ShowcaseViews, { type ShowcaseTab } from './ShowcaseViews';
import WorkspaceView from './WorkspaceView';
import './UrbanDeliveryLab.css';

export interface UrbanDeliveryLabProps {
  active: boolean;
}

type AppMode = 'showcase' | 'workspace';

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const DiffList: React.FC<{ items: DatasetDiffEntry[] }> = ({ items }) => {
  if (!items.length) {
    return <p className="ud-muted">没有字段变更。</p>;
  }
  return (
    <div className="flex flex-col gap-1.5 max-h-[380px] overflow-auto">
      {items.map((item, idx) => (
        <div
          key={`${item.scope}-${item.label}-${idx}`}
          className="px-2.5 py-1.5 rounded border border-default bg-surface-1 text-caption"
        >
          <span
            className={`ud-chip mr-2 ${
              item.kind === 'added'
                ? 'ud-chip-success'
                : item.kind === 'removed'
                  ? 'ud-chip-danger'
                  : 'ud-chip-brand'
            }`}
          >
            {item.kind === 'added' ? '新增' : item.kind === 'removed' ? '移除' : '变更'}
          </span>
          <span className="font-medium text-1">
            {item.scope} · {item.label}
          </span>
          {(item.before !== undefined || item.after !== undefined) && (
            <span className="ud-muted ml-2">
              {item.before ?? '—'} → {item.after ?? '—'}
            </span>
          )}
        </div>
      ))}
    </div>
  );
};

const UrbanDeliveryLab: React.FC<UrbanDeliveryLabProps> = () => {
  const assetLibraryPath = useVehicleStore((s) => s.assetLibraryPath);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [storeState, setStoreState] = useState<UrbanDeliveryStoreState>(() =>
    loadUrbanDeliveryStoreFromLocal(),
  );
  const [mode, setMode] = useState<AppMode>('showcase');
  const [previewDraft, setPreviewDraft] = useState(false);
  const [showcaseTab, setShowcaseTab] = useState<ShowcaseTab>('overview');
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(
    () => storeState.published.rows[0]?.id || '',
  );

  // Workspace working copy state
  const [wsSceneId, setWsSceneId] = useState<string>(() => storeState.draft.rows[0]?.id || '');
  const [workCopy, setWorkCopy] = useState<UrbanDeliveryScenario | null>(() =>
    storeState.draft.rows[0] ? v5Clone(storeState.draft.rows[0]) : null,
  );
  const [workCatalog, setWorkCatalog] = useState<UrbanDeliveryCatalog>(() =>
    v5Clone(storeState.draft.catalog),
  );
  const [workDirty, setWorkDirty] = useState(false);

  // Modals
  const [diffModalOpen, setDiffModalOpen] = useState(false);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [pendingImport, setPendingImport] = useState<UrbanDeliveryDataset | null>(null);

  // Attempt loading disk store in Tauri runtime
  useEffect(() => {
    let cancelled = false;
    void loadUrbanDeliveryStoreFromDisk(assetLibraryPath).then((diskState) => {
      if (cancelled || !diskState) return;
      setStoreState(diskState);
      saveUrbanDeliveryStoreToLocal(diskState);
      setSelectedScenarioId(diskState.published.rows[0]?.id || '');
      setWsSceneId(diskState.draft.rows[0]?.id || '');
      setWorkCopy(diskState.draft.rows[0] ? v5Clone(diskState.draft.rows[0]) : null);
      setWorkCatalog(v5Clone(diskState.draft.catalog));
      setWorkDirty(false);
    });
    return () => {
      cancelled = true;
    };
  }, [assetLibraryPath]);

  const persistStore = useCallback(
    (next: UrbanDeliveryStoreState) => {
      setStoreState(next);
      saveUrbanDeliveryStoreToLocal(next);
      void saveUrbanDeliveryStoreToDisk(next, assetLibraryPath);
    },
    [assetLibraryPath],
  );

  const syncWorkspaceFromDraft = useCallback(
    (draft: UrbanDeliveryDataset, targetId?: string) => {
      const found = draft.rows.find((r) => r.id === targetId) ?? draft.rows[0] ?? null;
      setWsSceneId(found?.id || '');
      setWorkCopy(found ? v5Clone(found) : null);
      setWorkCatalog(v5Clone(draft.catalog));
      setWorkDirty(false);
    },
    [],
  );

  const displayDataset = useMemo(
    () => (previewDraft ? storeState.draft : storeState.published),
    [previewDraft, storeState.draft, storeState.published],
  );

  const publishedToDraftDiff = useMemo(
    () => computeDatasetDiff(storeState.published, storeState.draft),
    [storeState.published, storeState.draft],
  );

  const importDiff = useMemo(
    () => (pendingImport ? computeDatasetDiff(storeState.draft, pendingImport) : []),
    [pendingImport, storeState.draft],
  );

  const handleChangeWorkCopy = useCallback(
    (updater: (prev: UrbanDeliveryScenario) => UrbanDeliveryScenario) => {
      setWorkCopy((prev) => {
        if (!prev) return prev;
        const next = updater(v5Clone(prev));
        syncLegacyProjections(next, workCatalog);
        return next;
      });
      setWorkDirty(true);
    },
    [workCatalog],
  );

  const handleChangeWorkCatalog = useCallback(
    (updater: (prev: UrbanDeliveryCatalog) => UrbanDeliveryCatalog) => {
      setWorkCatalog((prev) => updater(v5Clone(prev)));
      setWorkDirty(true);
    },
    [],
  );

  const handleAddNewScene = () => {
    const existingNames = new Set(storeState.draft.rows.map((r) => r.name));
    let name = '新场景';
    let n = 1;
    while (existingNames.has(name)) {
      n += 1;
      name = `新场景 ${n}`;
    }
    const created = createEmptyScenarioV5(undefined, name);
    const nextDraft = v5Clone(storeState.draft);
    nextDraft.rows.unshift(created);
    try {
      checkV5(nextDraft);
    } catch (err) {
      void message.error(err instanceof Error ? err.message : '新增场景失败');
      return;
    }
    persistStore({ ...storeState, draft: nextDraft });
    syncWorkspaceFromDraft(nextDraft, created.id);
    void message.success(`已在草稿新增「${name}」`);
  };

  const handleCloneVariant = () => {
    if (!workCopy) return;
    const variant = cloneScenarioVariant(
      workCopy,
      storeState.draft.rows.map((r) => r.name),
      workCatalog,
    );
    const nextDraft = v5Clone(storeState.draft);
    nextDraft.catalog = v5Clone(workCatalog);
    nextDraft.rows.unshift(variant);
    try {
      checkV5(nextDraft);
    } catch (err) {
      void message.error(err instanceof Error ? err.message : '复制变体失败');
      return;
    }
    persistStore({ ...storeState, draft: nextDraft });
    syncWorkspaceFromDraft(nextDraft, variant.id);
    void message.success(`已复制变体「${variant.name}」`);
  };

  const handleDeleteScene = () => {
    if (!workCopy) return;
    const nextDraft = v5Clone(storeState.draft);
    nextDraft.rows = nextDraft.rows.filter((r) => r.id !== workCopy.id);
    if (!nextDraft.rows.length) {
      void message.warning('至少保留一个场景');
      return;
    }
    persistStore({ ...storeState, draft: nextDraft });
    syncWorkspaceFromDraft(nextDraft);
    void message.success('已从草稿删除场景');
  };

  const handleSaveWorkCopy = () => {
    if (!workCopy) return;
    const nextDraft = v5Clone(storeState.draft);
    nextDraft.catalog = v5Clone(workCatalog);
    const nextRow = v5Clone(workCopy);
    syncLegacyProjections(nextRow, nextDraft.catalog);
    const idx = nextDraft.rows.findIndex((r) => r.id === nextRow.id);
    if (idx >= 0) nextDraft.rows[idx] = nextRow;
    else nextDraft.rows.unshift(nextRow);
    try {
      checkV5(nextDraft);
    } catch (err) {
      void message.error(err instanceof Error ? err.message : '校验未通过');
      return;
    }
    persistStore({ ...storeState, draft: nextDraft });
    setWorkCopy(v5Clone(nextRow));
    setWorkDirty(false);
    void message.success('已保存到草稿');
  };

  const handlePublish = () => {
    if (workDirty) {
      void message.warning('当前配置区有未保存修改，请先保存草稿或取消');
      return;
    }
    const nextPub = v5Clone(storeState.draft);
    nextPub.date = todayIso();
    try {
      checkV5(nextPub);
    } catch (err) {
      void message.error(err instanceof Error ? err.message : '发布前校验未通过');
      return;
    }
    const nextState: UrbanDeliveryStoreState = {
      format: 5,
      draft: v5Clone(nextPub),
      published: nextPub,
      version: storeState.version + 1,
      history: [
        { v: storeState.version, savedAt: todayIso(), data: v5Clone(storeState.published) },
        ...storeState.history,
      ],
    };
    persistStore(nextState);
    syncWorkspaceFromDraft(nextState.draft, wsSceneId);
    setPublishModalOpen(false);
    setPreviewDraft(false);
    setMode('showcase');
    void message.success(`已发布至正式展示页 v${nextState.version}`);
  };

  const handleRestoreHistory = (data: UrbanDeliveryDataset) => {
    try {
      const normalized = migrateDatasetToV5(data);
      checkV5(normalized);
      persistStore({ ...storeState, draft: normalized });
      syncWorkspaceFromDraft(normalized);
      setHistoryModalOpen(false);
      setMode('workspace');
      void message.success('已恢复到草稿，重新发布后生效');
    } catch (err) {
      void message.error(err instanceof Error ? err.message : '恢复失败');
    }
  };

  const handleImportFile = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const migrated = migrateDatasetToV5(parsed);
      checkV5(migrated);
      setPendingImport(migrated);
    } catch (err) {
      void message.error(err instanceof Error ? err.message : '导入 JSON 校验失败');
    }
  };

  const handleExportHtml = async () => {
    const html = buildOfflineShowcaseHtml(storeState.published, storeState.version);
    const saved = await saveExportedFile({
      data: html,
      defaultFileName: `${todayIso()}-城配场景展示-v${storeState.version}.html`,
      filterName: 'HTML 离线展示页',
      extensions: ['html'],
    });
    if (saved) void message.success('已导出离线 HTML 展示页');
  };

  const handleExportJson = async () => {
    const json = JSON.stringify(storeState.draft, null, 2);
    const saved = await saveExportedFile({
      data: json,
      defaultFileName: `${todayIso()}-城配场景草稿-V5.json`,
      filterName: 'JSON 数据文件',
      extensions: ['json'],
    });
    if (saved) void message.success('已导出草稿 JSON');
  };

  const handleResetBuiltin = () => {
    const fresh = createInitialStoreState();
    persistStore(fresh);
    setSelectedScenarioId(fresh.published.rows[0]?.id || '');
    syncWorkspaceFromDraft(fresh.draft);
    setPreviewDraft(false);
    void message.success('已重置为内置 6 个城配场景');
  };

  const openAnatomy = (id: string) => {
    setSelectedScenarioId(id);
    setShowcaseTab('anatomy');
  };

  const editInWorkspace = (id: string) => {
    if (workDirty) {
      void message.warning('工作区存在未保存修改，请先保存或取消后再切换');
      setMode('workspace');
      return;
    }
    syncWorkspaceFromDraft(storeState.draft, id);
    setMode('workspace');
  };

  const gapSceneCount = storeState.draft.rows.filter(
    (s) => computeScenarioGaps(s, storeState.draft.extra).length > 0,
  ).length;

  return (
    <div className="ud-lab" data-testid="urban-delivery-lab">
      <div className="ud-topbar">
        <div className="ud-topbar-left">
          <span className="ud-brand-title">
            <ApartmentOutlined className="text-brand" />
            城配场景
          </span>
          <span className="ud-chip ud-chip-brand">
            {previewDraft ? '草稿预览' : `v${storeState.version}`}
          </span>
          <Segmented
            value={mode}
            onChange={(val) => setMode(val as AppMode)}
            options={[
              { value: 'showcase', label: '展示' },
              { value: 'workspace', label: '配置工作区' },
            ]}
          />
          {mode === 'showcase' && (
            <Segmented
              value={showcaseTab}
              onChange={(val) => setShowcaseTab(val as ShowcaseTab)}
              options={[
                { value: 'overview', label: '场景全景' },
                { value: 'compare', label: '深度对比' },
                { value: 'anatomy', label: '场景解剖' },
                { value: 'assets', label: '素材图鉴' },
              ]}
            />
          )}
        </div>

        <div className="ud-topbar-right">
          <span className="ud-muted">
            {displayDataset.date || '内置数据'} · 标准库 v{displayDataset.catalog.version}
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            hidden
            onChange={(e) => {
              void handleImportFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <Button icon={<ImportOutlined />} onClick={() => fileInputRef.current?.click()}>
            导入 JSON
          </Button>
          {mode === 'workspace' ? (
            <>
              <Button
                icon={<EyeOutlined />}
                onClick={() => {
                  setPreviewDraft(true);
                  setMode('showcase');
                }}
              >
                预览草稿
              </Button>
              <Button
                type="primary"
                icon={<RocketOutlined />}
                onClick={() => setPublishModalOpen(true)}
              >
                发布版本
              </Button>
            </>
          ) : (
            <ExportActionButton
              items={[
                { key: 'html', label: '导出 HTML', onClick: handleExportHtml },
                { key: 'json', label: '导出 JSON', onClick: handleExportJson },
              ]}
            />
          )}
          <Popconfirm
            title="重置为内置 6 个城配场景？"
            description="将清空当前本地草稿、发布版与历史记录。"
            okText="重置"
            cancelText="取消"
            onConfirm={handleResetBuiltin}
          >
            <Button icon={<UndoOutlined />} aria-label="重置为内置场景" />
          </Popconfirm>
        </div>
      </div>

      {previewDraft && mode === 'showcase' && (
        <div className="ud-preview-banner">
          <span>正在预览未发布草稿，正式展示版本保持不变。</span>
          <div className="flex items-center gap-2">
            <Button size="small" onClick={() => setPreviewDraft(false)}>
              退出预览
            </Button>
            <Button size="small" onClick={() => setMode('workspace')}>
              返回工作区
            </Button>
          </div>
        </div>
      )}

      <div className="ud-scroll-body">
        {mode === 'showcase' ? (
          <ShowcaseViews
            tab={showcaseTab}
            scenarios={displayDataset.rows}
            catalog={displayDataset.catalog}
            extra={displayDataset.extra}
            selectedScenarioId={selectedScenarioId}
            onSelectScenario={setSelectedScenarioId}
            onOpenAnatomy={openAnatomy}
            onEditInWorkspace={editInWorkspace}
          />
        ) : (
          <WorkspaceView
            scenarios={storeState.draft.rows}
            activeSceneId={wsSceneId}
            workCopy={workCopy}
            workCatalog={workCatalog}
            extra={storeState.draft.extra}
            workDirty={workDirty}
            onSelectScene={(id) => syncWorkspaceFromDraft(storeState.draft, id)}
            onChangeWorkCopy={handleChangeWorkCopy}
            onChangeWorkCatalog={handleChangeWorkCatalog}
            onAddNewScene={handleAddNewScene}
            onCloneVariant={handleCloneVariant}
            onDeleteScene={handleDeleteScene}
            onCancelWorkCopy={() => {
              syncWorkspaceFromDraft(storeState.draft, wsSceneId);
              void message.info('已取消未保存修改');
            }}
            onSaveWorkCopy={handleSaveWorkCopy}
            onOpenDiff={() => setDiffModalOpen(true)}
            onOpenHistory={() => setHistoryModalOpen(true)}
          />
        )}
      </div>

      <Modal
        open={diffModalOpen}
        title="与已发布版本对比"
        width={680}
        destroyOnHidden
        footer={<Button onClick={() => setDiffModalOpen(false)}>关闭</Button>}
        onCancel={() => setDiffModalOpen(false)}
      >
        <DiffList items={publishedToDraftDiff} />
      </Modal>

      <Modal
        open={publishModalOpen}
        title="发布本地版本"
        width={680}
        destroyOnHidden
        okText="确认发布"
        cancelText="取消"
        onCancel={() => setPublishModalOpen(false)}
        onOk={handlePublish}
      >
        <p className="ud-sub mb-3">
          共 {storeState.draft.rows.length} 个场景，{gapSceneCount} 个仍有缺项。发布后旧版本会保留在版本记录中。
        </p>
        <DiffList items={publishedToDraftDiff} />
      </Modal>

      <Modal
        open={historyModalOpen}
        title="本地版本记录"
        width={600}
        destroyOnHidden
        footer={<Button onClick={() => setHistoryModalOpen(false)}>关闭</Button>}
        onCancel={() => setHistoryModalOpen(false)}
      >
        <p className="ud-muted mb-3">
          当前已发布 v{storeState.version} · {storeState.published.date || '内置数据'}。恢复会替换草稿，重新发布后生效。
        </p>
        {storeState.history.length === 0 ? (
          <p className="ud-muted">暂无历史发布记录。</p>
        ) : (
          <div className="flex flex-col gap-2">
            {storeState.history.map((entry, idx) => (
              <div
                key={`${entry.v}-${idx}`}
                className="ud-between px-3 py-2 rounded border border-default bg-surface-1"
              >
                <span className="text-aux text-1">
                  v{entry.v} · {entry.savedAt || entry.data.date || '—'} · {entry.data.rows.length}{' '}
                  个场景
                </span>
                <Button size="small" onClick={() => handleRestoreHistory(entry.data)}>
                  恢复到草稿
                </Button>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(pendingImport)}
        title="确认导入并替换草稿"
        width={680}
        destroyOnHidden
        okText="确认导入草稿"
        cancelText="取消"
        onCancel={() => setPendingImport(null)}
        onOk={() => {
          if (pendingImport) {
            persistStore({ ...storeState, draft: pendingImport });
            syncWorkspaceFromDraft(pendingImport);
            setMode('workspace');
            void message.success(`已导入 ${pendingImport.rows.length} 个场景到草稿`);
          }
          setPendingImport(null);
        }}
      >
        <p className="ud-sub mb-3">
          将用导入数据替换当前草稿，已发布版本不变。共 {pendingImport?.rows.length ?? 0} 个场景。
        </p>
        <DiffList items={importDiff} />
      </Modal>
    </div>
  );
};

export default UrbanDeliveryLab;
