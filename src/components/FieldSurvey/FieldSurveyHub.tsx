import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Space, Table, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  CopyOutlined,
  DeleteOutlined,
  EyeOutlined,
  FolderOpenOutlined,
  InboxOutlined,
  ReloadOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { useVehicleStore } from '../../store/vehicleStore';
import { buildFieldSurveyAgentPrompt } from '../../utils/fieldSurvey';
import { formatErrorMessage } from '../../utils/errorMessage';
import { LIBRARY_PATH_MISSING_TEXT, openLibraryPathSettings } from '../../utils/libraryPathPrompt';
import ListToolbar from '../common/ListToolbar';
import SearchInput from '../common/SearchInput';
import FacetChips from '../common/FacetChips';
import StatusDot from '../common/StatusDot';
import RowActions from '../common/RowActions';
import GuideEmpty from '../common/GuideEmpty';
import { pagePagination } from '../common/tablePresets';
import FieldSurveyInspector from './FieldSurveyInspector';
import {
  deleteFieldSurvey,
  formatSurveyBytes,
  importFieldSurveyZip,
  isTauriRuntime,
  loadSurveyInboxPath,
  openFsPath,
  pickSurveyInboxDir,
  pickSurveyZipFile,
  saveSurveyInboxPath,
  scanFieldSurveys,
  scanSurveyInbox,
  type FieldSurveySummary,
  type SurveyInboxCandidate,
} from './fieldSurveyService';

type StatusFilter = '' | 'pending' | 'reported' | 'risk' | 'pending_scale';

const FieldSurveyHub: React.FC = () => {
  const assetLibraryPath = useVehicleStore((s) => s.assetLibraryPath) ?? '';
  const tauri = isTauriRuntime();

  const [items, setItems] = useState<FieldSurveySummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('');
  const [inboxPath, setInboxPath] = useState<string>(() => loadSurveyInboxPath());
  const [inboxCandidates, setInboxCandidates] = useState<SurveyInboxCandidate[]>([]);
  const [selectedSummary, setSelectedSummary] = useState<FieldSurveySummary | null>(null);

  const loadAll = useCallback(async () => {
    if (tauri && !assetLibraryPath.trim()) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const list = await scanFieldSurveys(assetLibraryPath);
      setItems(list);
      if (tauri && inboxPath.trim()) {
        const candidates = await scanSurveyInbox(inboxPath);
        setInboxCandidates(candidates);
      } else {
        setInboxCandidates([]);
      }
    } catch (err) {
      message.error(formatErrorMessage('扫描现场调研目录失败', err));
    } finally {
      setLoading(false);
    }
  }, [assetLibraryPath, inboxPath, tauri]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleImportZip = async (zipPath?: string) => {
    if (!tauri) {
      message.info('当前处于浏览器预览模式，请在桌面端导入 .vpwsurvey.zip');
      return;
    }
    if (!assetLibraryPath.trim()) {
      openLibraryPathSettings();
      return;
    }
    const target = zipPath ?? (await pickSurveyZipFile());
    if (!target) return;
    setImporting(true);
    try {
      const created = await importFieldSurveyZip(assetLibraryPath, target);
      message.success(`已归档调研「${created.title}」`);
      await loadAll();
      setSelectedSummary(created);
    } catch (err) {
      message.error(formatErrorMessage('导入调研包失败', err));
    } finally {
      setImporting(false);
    }
  };

  const handlePickInbox = async () => {
    const dir = await pickSurveyInboxDir();
    if (!dir) return;
    saveSurveyInboxPath(dir);
    setInboxPath(dir);
    message.success('已设置调研包收件箱目录');
  };

  const handleCopyPrompt = async (row: FieldSurveySummary) => {
    const prompt = buildFieldSurveyAgentPrompt({
      absDirPath: row.absPath,
      title: row.title,
      surveyDate: row.surveyDate ?? undefined,
      hasPendingScale: row.pendingScaleCount > 0,
      uncalibratedRecCount: row.uncalibratedRecordingCount,
    });
    await navigator.clipboard.writeText(prompt);
    message.success('已复制 Agent 分析指令');
  };

  const handleDelete = async (row: FieldSurveySummary) => {
    try {
      await deleteFieldSurvey(assetLibraryPath, row.dirName);
      message.success(`已将「${row.title}」移入废纸篓`);
      await loadAll();
    } catch (err) {
      message.error(formatErrorMessage('移入废纸篓失败', err));
    }
  };

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return items.filter((row) => {
      if (statusFilter === 'pending' && row.hasReport) return false;
      if (statusFilter === 'reported' && !row.hasReport) return false;
      if (statusFilter === 'risk' && row.riskCount === 0) return false;
      if (statusFilter === 'pending_scale' && row.pendingScaleCount === 0) return false;
      if (!q) return true;
      return (
        row.title.toLowerCase().includes(q) ||
        (row.locationLabel ?? '').toLowerCase().includes(q) ||
        (row.surveyDate ?? '').toLowerCase().includes(q) ||
        row.dirName.toLowerCase().includes(q)
      );
    });
  }, [items, keyword, statusFilter]);

  const counts = useMemo(
    () => ({
      pending: items.filter((x) => !x.hasReport).length,
      reported: items.filter((x) => x.hasReport).length,
      risk: items.filter((x) => x.riskCount > 0).length,
      pendingScale: items.filter((x) => x.pendingScaleCount > 0).length,
    }),
    [items],
  );

  if (selectedSummary) {
    return (
      <FieldSurveyInspector
        summary={selectedSummary}
        onBack={() => {
          setSelectedSummary(null);
          void loadAll();
        }}
        onChanged={() => void loadAll()}
      />
    );
  }

  if (tauri && !assetLibraryPath.trim()) {
    return (
      <ListToolbar title="现场调研" fill>
        <GuideEmpty
          title={LIBRARY_PATH_MISSING_TEXT}
          description="现场调研归档目录存放在资产库下的 field-surveys/ 子目录，与车型资产互不干扰。"
          action={<Button onClick={openLibraryPathSettings}>打开设置</Button>}
        />
      </ListToolbar>
    );
  }

  const columns: ColumnsType<FieldSurveySummary> = [
    {
      title: '调研项目',
      dataIndex: 'title',
      key: 'title',
      ellipsis: true,
      render: (_, row) => (
        <div className="min-w-0">
          <div className="font-medium text-1 truncate">{row.title}</div>
          <div className="text-caption text-3 truncate">
            {row.surveyDate ?? '未定日期'}
            {row.locationLabel ? ` · ${row.locationLabel}` : ''}
          </div>
        </div>
      ),
    },
    {
      title: '素材概览',
      key: 'stats',
      width: 220,
      render: (_, row) => (
        <span className="text-aux text-2">
          {row.subjectCount} 组 · {row.photoCount} 图 · {row.videoCount} 视频 · {row.recordingCount} 录音
        </span>
      ),
    },
    {
      title: '状态',
      key: 'status',
      width: 190,
      render: (_, row) => (
        <Space size="small" wrap>
          {row.hasReport ? (
            <StatusDot tone="success">已回挂报告</StatusDot>
          ) : (
            <StatusDot tone="info">待投喂 Agent</StatusDot>
          )}
          {row.pendingScaleCount > 0 && (
            <StatusDot tone="warning">待看尺 {row.pendingScaleCount}</StatusDot>
          )}
          {row.riskCount > 0 && <StatusDot tone="danger">风险 {row.riskCount}</StatusDot>}
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 150,
      align: 'right',
      render: (_, row) => (
        <RowActions
          maxVisible={2}
          actions={[
            {
              key: 'open',
              label: '检视与微调',
              icon: <EyeOutlined />,
              onClick: () => setSelectedSummary(row),
            },
            {
              key: 'prompt',
              label: '复制 Agent 指令',
              icon: <CopyOutlined />,
              onClick: () => void handleCopyPrompt(row),
            },
            {
              key: 'dir',
              label: '打开目录',
              icon: <FolderOpenOutlined />,
              onClick: () => void openFsPath(row.absPath),
            },
            {
              key: 'delete',
              label: '移入废纸篓',
              icon: <DeleteOutlined />,
              danger: true,
              confirm: `确认将「${row.title}」移入废纸篓？`,
              onClick: () => void handleDelete(row),
            },
          ]}
        />
      ),
    },
  ];

  return (
    <ListToolbar
      title="现场调研"
      count={{ shown: filtered.length, total: items.length }}
      subtitle={assetLibraryPath ? `${assetLibraryPath}/field-surveys` : '浏览器预览模式'}
      fill
      padded={false}
      actions={
        <Space size="small">
          <Button icon={<InboxOutlined />} onClick={() => void handlePickInbox()}>
            {inboxPath ? '更换收件箱' : '设置收件箱'}
          </Button>
          <Button icon={<ReloadOutlined />} onClick={() => void loadAll()} loading={loading}>
            刷新
          </Button>
          <Button
            type="primary"
            icon={<UploadOutlined />}
            loading={importing}
            onClick={() => void handleImportZip()}
          >
            导入调研包
          </Button>
        </Space>
      }
      filters={
        <>
          <FacetChips
            clearable
            value={statusFilter}
            onChange={(val) => setStatusFilter(val as StatusFilter)}
            options={[
              { value: 'pending', label: '待分析', count: counts.pending },
              { value: 'reported', label: '已出报告', count: counts.reported },
              { value: 'risk', label: '含风险', count: counts.risk, tone: 'danger' },
              { value: 'pending_scale', label: '待看尺读数', count: counts.pendingScale, tone: 'warning' },
            ]}
          />
          <SearchInput
            className="ml-auto"
            value={keyword}
            onChange={setKeyword}
            placeholder="搜索标题、地点或日期"
            width="md"
          />
        </>
      }
    >
      {inboxCandidates.length > 0 && (
        <div className="px-3 py-2 border-b border-default bg-brand-weak flex flex-wrap items-center justify-between gap-2">
          <span className="text-aux text-1">
            在收件箱发现 <strong>{inboxCandidates.length}</strong> 个待导入调研包：
            {inboxCandidates[0].fileName}（{formatSurveyBytes(inboxCandidates[0].sizeBytes)}）
          </span>
          <Button
            size="small"
            type="primary"
            loading={importing}
            onClick={() => void handleImportZip(inboxCandidates[0].absPath)}
          >
            一键导入最新包
          </Button>
        </div>
      )}

      {items.length === 0 && !loading ? (
        <GuideEmpty
          title="还没有归档的现场调研"
          description="在 iPhone「调研」Tab 打包导出 .vpwsurvey.zip，通过 AirDrop 或 iCloud 传回后点击右上角「导入调研包」。"
          action={<Button onClick={() => void handleImportZip()}>导入调研包</Button>}
        />
      ) : (
        <div className="flex-1 min-h-0 overflow-auto p-3">
          <Table<FieldSurveySummary>
            rowKey="absPath"
            size="small"
            loading={loading}
            columns={columns}
            dataSource={filtered}
            pagination={pagePagination()}
            onRow={(row) => ({
              onClick: () => setSelectedSummary(row),
              className: 'cursor-pointer',
            })}
          />
        </div>
      )}
    </ListToolbar>
  );
};

export default FieldSurveyHub;
