import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, InputNumber, Segmented, Select, Space, Tooltip, message } from 'antd';
import {
  ArrowLeftOutlined,
  CopyOutlined,
  DeleteOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import { FIELD_SURVEY_OVERLAY_PALETTE } from '../../design-tokens/domains.js';
import {
  assignMediaBatchToSubject,
  buildDimensionsSummaryCsv,
  buildDimensionsSummaryMarkdown,
  buildFieldSurveyAgentPrompt,
  formatHHmmss,
  formatOffsetMMSS,
  promoteMediaToAnchorView,
  updatePinMeta,
  type DimensionAnnotation,
  type DimensionUnit,
  type MeasureConfidence,
  type MediaAssetMeta,
  type SurveyFindingTag,
  type SurveyManifestV1,
  type SurveyPin,
} from '../../utils/fieldSurvey';
import { formatErrorMessage } from '../../utils/errorMessage';
import ExportActionButton from '../common/ExportActionButton';
import StatusDot from '../common/StatusDot';
import FieldSurveyReportDrawer from './FieldSurveyReportDrawer';
import {
  openFsPath,
  readSurveyManifest,
  readSurveyMediaBlob,
  rewriteSurveyIndexOnly,
  saveEditedSurveyProject,
  type FieldSurveySummary,
} from './fieldSurveyService';

interface FieldSurveyInspectorProps {
  summary: FieldSurveySummary;
  onBack: () => void;
  onChanged: () => void;
}

type ListMode = 'timeline' | 'subject';
type CanvasTool = 'view' | 'dimension' | 'pin';

const TAG_OPTIONS: Array<{ value: SurveyFindingTag; label: string }> = [
  { value: 'risk', label: '风险' },
  { value: 'question', label: '疑问' },
  { value: 'highlight', label: '亮点' },
];

const CONF_OPTIONS: Array<{ value: MeasureConfidence; label: string }> = [
  { value: 'measured', label: '实测' },
  { value: 'estimated', label: '估算' },
  { value: 'pending_scale_read', label: '待看尺读数' },
];

const UNIT_OPTIONS: Array<{ value: DimensionUnit; label: string }> = [
  { value: 'mm', label: 'mm' },
  { value: 'cm', label: 'cm' },
  { value: 'm', label: 'm' },
  { value: '°', label: '°' },
];

function formatClock(ms: number): string {
  const raw = formatHHmmss(ms);
  return `${raw.slice(0, 2)}:${raw.slice(2, 4)}:${raw.slice(4, 6)}`;
}

function makeLocalId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

const FieldSurveyInspector: React.FC<FieldSurveyInspectorProps> = ({
  summary,
  onBack,
  onChanged,
}) => {
  const [manifest, setManifest] = useState<SurveyManifestV1 | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(() => new Set());
  const [listMode, setListMode] = useState<ListMode>('timeline');
  const [activeMediaId, setActiveMediaId] = useState<string | null>(null);
  const [tool, setTool] = useState<CanvasTool>('view');
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [draftStart, setDraftStart] = useState<{ xNorm: number; yNorm: number } | null>(null);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);

  // 长录音联动播放器
  const [activeRecId, setActiveRecId] = useState<string | null>(null);
  const [activeRecUrl, setActiveRecUrl] = useState<string | null>(null);
  const [pendingSeekSec, setPendingSeekSec] = useState<number | null>(null);
  const recAudioRef = useRef<HTMLAudioElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const draggingPinRef = useRef<{ pinId: string; anchorViewId: string } | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void readSurveyManifest(summary.absPath)
      .then((m) => {
        if (!alive) return;
        setManifest(m);
        setDirtyIds(new Set());
        const first = Object.values(m.media)
          .filter((x) => !x.excluded)
          .sort((a, b) => a.orderIndex - b.orderIndex || a.capturedAtMs - b.capturedAtMs)[0];
        setActiveMediaId(first?.id ?? null);
        setActiveRecId(m.recordings[0]?.id ?? null);
      })
      .catch((err) => {
        if (alive) message.error(formatErrorMessage('读取调研清单失败', err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [summary.absPath]);

  const activeMedia = useMemo(
    () => (manifest && activeMediaId ? manifest.media[activeMediaId] ?? null : null),
    [manifest, activeMediaId],
  );

  // 加载当前主视图媒体（照片优先加载 _originals/ 无损底片以便放大校核卷尺）
  useEffect(() => {
    if (!activeMedia) {
      setMediaUrl(null);
      return;
    }
    let alive = true;
    let url: string | null = null;
    const rel =
      activeMedia.kind === 'photo'
        ? activeMedia.originalBackupRelPath || activeMedia.exportedRelPath || activeMedia.originalRelPath
        : activeMedia.exportedRelPath || activeMedia.originalRelPath;

    setMediaUrl(null);
    void readSurveyMediaBlob(summary.absPath, rel)
      .then((blob) => {
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setMediaUrl(url);
      })
      .catch(() => {
        if (alive && rel !== activeMedia.exportedRelPath && activeMedia.exportedRelPath) {
          void readSurveyMediaBlob(summary.absPath, activeMedia.exportedRelPath)
            .then((fallbackBlob) => {
              if (!alive) return;
              url = URL.createObjectURL(fallbackBlob);
              setMediaUrl(url);
            })
            .catch(() => {});
        }
      });

    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [summary.absPath, activeMedia]);

  // 加载外部长录音并支持按秒数锚点跳转
  useEffect(() => {
    if (!manifest || !activeRecId) {
      setActiveRecUrl(null);
      return;
    }
    const rec = manifest.recordings.find((r) => r.id === activeRecId);
    if (!rec) return;
    const rel = rec.exportedRelPath || rec.originalRelPath;
    let alive = true;
    let url: string | null = null;
    void readSurveyMediaBlob(summary.absPath, rel)
      .then((blob) => {
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setActiveRecUrl(url);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [summary.absPath, manifest, activeRecId]);

  useEffect(() => {
    if (pendingSeekSec === null || !recAudioRef.current || !activeRecUrl) return;
    const el = recAudioRef.current;
    const apply = () => {
      el.currentTime = pendingSeekSec;
      void el.play().catch(() => {});
      setPendingSeekSec(null);
    };
    if (el.readyState >= 1) apply();
    else {
      el.addEventListener('loadedmetadata', apply, { once: true });
      return () => el.removeEventListener('loadedmetadata', apply);
    }
  }, [pendingSeekSec, activeRecUrl]);

  const orderedMedia = useMemo(() => {
    if (!manifest) return [];
    return Object.values(manifest.media)
      .filter((m) => !m.excluded)
      .sort((a, b) => a.orderIndex - b.orderIndex || a.capturedAtMs - b.capturedAtMs);
  }, [manifest]);

  const anchorView = useMemo(() => {
    if (!manifest || !activeMediaId) return undefined;
    return manifest.subjects
      .flatMap((s) => s.anchorViews)
      .find((v) => v.mediaId === activeMediaId);
  }, [manifest, activeMediaId]);

  const markDirty = (mediaId: string) => {
    setDirtyIds((prev) => {
      const next = new Set(prev);
      next.add(mediaId);
      return next;
    });
  };

  const updateMedia = (updated: MediaAssetMeta) => {
    setManifest((prev) =>
      prev ? { ...prev, media: { ...prev.media, [updated.id]: updated } } : prev,
    );
    markDirty(updated.id);
  };

  const getNormCoords = (clientX: number, clientY: number) => {
    const el = imgRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      xNorm: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      yNorm: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!manifest || !activeMedia || activeMedia.kind !== 'photo') return;
    const pt = getNormCoords(e.clientX, e.clientY);
    if (!pt) return;

    if (tool === 'pin' && anchorView) {
      const nextNum = anchorView.pins.reduce((m, p) => Math.max(m, p.number), 0) + 1;
      const newPin: SurveyPin = {
        id: makeLocalId('pin'),
        number: nextNum,
        xNorm: pt.xNorm,
        yNorm: pt.yNorm,
        tags: [],
        mediaIds: [],
      };
      setManifest({
        ...manifest,
        subjects: manifest.subjects.map((s) => ({
          ...s,
          anchorViews: s.anchorViews.map((v) =>
            v.id === anchorView.id ? { ...v, pins: [...v.pins, newPin] } : v,
          ),
        })),
      });
      setSelectedPinId(newPin.id);
      markDirty(activeMedia.id);
      return;
    }

    if (tool === 'dimension') {
      if (!draftStart) {
        setDraftStart(pt);
      } else {
        const nextDim: DimensionAnnotation = {
          id: makeLocalId('dim'),
          p1: draftStart,
          p2: pt,
          value: null,
          unit: 'mm',
          confidence: 'pending_scale_read',
          createdAtMs: Date.now(),
        };
        updateMedia({
          ...activeMedia,
          role: activeMedia.role === 'unclassified' ? 'closeup' : activeMedia.role,
          dimensions: [...activeMedia.dimensions, nextDim],
        });
        setDraftStart(null);
      }
    }
  };

  const handleSave = async () => {
    if (!manifest) return;
    setSaving(true);
    try {
      const saved = await saveEditedSurveyProject(summary.absPath, manifest, [...dirtyIds]);
      setManifest(saved);
      setDirtyIds(new Set());
      onChanged();
      message.success('已重烘焙带标图并写回 INDEX.md 与清单');
    } catch (err) {
      message.error(formatErrorMessage('保存调研项目失败', err));
    } finally {
      setSaving(false);
    }
  };

  const handleCopyAgentPrompt = async () => {
    if (!manifest) return;
    const hasPendingScale = Object.values(manifest.media).some((m) =>
      m.dimensions.some((d) => d.confidence === 'pending_scale_read'),
    );
    const uncalibratedRecCount = manifest.recordings.filter((r) => r.needsCalibration).length;
    const prompt = buildFieldSurveyAgentPrompt({
      absDirPath: summary.absPath,
      title: manifest.title,
      surveyDate: manifest.surveyDate,
      hasPendingScale,
      uncalibratedRecCount,
    });
    await navigator.clipboard.writeText(prompt);
    message.success('已复制 Agent 分析指令，切到外部 Agent 粘贴即可运行');
  };

  const handleDownloadCsv = () => {
    if (!manifest) return;
    const csv = buildDimensionsSummaryCsv(manifest);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${manifest.title}_尺寸汇总.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const selectedPin = anchorView?.pins.find((p) => p.id === selectedPinId);
  const activeSubject = manifest?.subjects.find((s) => s.id === activeMedia?.subjectId);
  const dirtyCount = dirtyIds.size;

  if (loading || !manifest) {
    return (
      <div className="surface-container border border-default rounded-lg p-6 text-2">
        正在加载调研项目…
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-3">
      {/* 顶部工具条 */}
      <div className="surface-container border border-default rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <Space size="small" wrap>
          <Button icon={<ArrowLeftOutlined />} onClick={onBack}>
            返回台账
          </Button>
          <span className="font-semibold text-title text-1">{manifest.title}</span>
          <span className="text-caption text-3">{manifest.surveyDate ?? '未定日期'}</span>
          {dirtyCount > 0 && <StatusDot tone="warning">未保存改动 ({dirtyCount})</StatusDot>}
        </Space>

        <Space size="small" wrap>
          {summary.hasReport && (
            <Button icon={<FileTextOutlined />} onClick={() => setReportOpen(true)}>
              查看报告
            </Button>
          )}
          <Button icon={<FolderOpenOutlined />} onClick={() => void openFsPath(summary.absPath)}>
            打开目录
          </Button>
          <Button icon={<CopyOutlined />} onClick={() => void handleCopyAgentPrompt()}>
            复制 Agent 指令
          </Button>
          <ExportActionButton
            buttonType="default"
            items={[
              { key: 'csv', label: '导出尺寸汇总 CSV', onClick: handleDownloadCsv },
              {
                key: 'md',
                label: '复制尺寸汇总 Markdown',
                onClick: async () => {
                  await navigator.clipboard.writeText(buildDimensionsSummaryMarkdown(manifest));
                  message.success('已复制尺寸表 Markdown');
                },
              },
              {
                key: 'reindex',
                label: '重生成 INDEX.md',
                onClick: async () => {
                  await rewriteSurveyIndexOnly(summary.absPath, manifest);
                  message.success('已重写 INDEX.md');
                },
              },
            ]}
          />
          <Button
            type={dirtyCount > 0 ? 'primary' : 'default'}
            icon={<SaveOutlined />}
            loading={saving}
            onClick={() => void handleSave()}
          >
            保存并重烘焙
          </Button>
        </Space>
      </div>

      {/* 三栏主体 */}
      <div className="flex flex-1 min-h-0 gap-3">
        {/* 左栏：素材列表 */}
        <aside className="w-72 shrink-0 surface-container border border-default rounded-lg flex flex-col min-h-0 overflow-hidden">
          <div className="p-2 border-b border-default flex justify-center">
            <Segmented
              block
              value={listMode}
              onChange={(v) => setListMode(v as ListMode)}
              options={[
                { label: `时间轴 (${orderedMedia.length})`, value: 'timeline' },
                { label: `按对象 (${manifest.subjects.length})`, value: 'subject' },
              ]}
            />
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {listMode === 'timeline'
              ? orderedMedia.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setActiveMediaId(m.id);
                      setDraftStart(null);
                      setSelectedPinId(null);
                    }}
                    className={`w-full text-left rounded-md px-2.5 py-2 border transition-colors ${
                      activeMediaId === m.id
                        ? 'border-brand-border bg-brand-weak text-1'
                        : 'border-transparent hover:bg-surface-hover text-2'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-caption">
                      <span className="font-mono font-semibold">
                        {m.capturedTimeSource === 'file_mtime' ? '时间待考' : formatClock(m.capturedAtMs)}
                      </span>
                      <span className="text-3">
                        {m.role === 'overview' ? '全景' : m.kind === 'video' ? '视频' : m.kind === 'audio' ? '语音' : '图'}
                      </span>
                    </div>
                    <div className="truncate text-aux mt-0.5">{m.caption || m.originalRelPath}</div>
                    {m.recordingAnchor && (
                      <div className="mt-1">
                        <Button
                          size="small"
                          type="text"
                          className="!px-1 !h-5 text-caption"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveRecId(m.recordingAnchor!.recordingId);
                            setPendingSeekSec(m.recordingAnchor!.offsetSec);
                          }}
                        >
                          录音 {formatOffsetMMSS(m.recordingAnchor.offsetSec)}
                        </Button>
                      </div>
                    )}
                  </button>
                ))
              : manifest.subjects.map((sub) => (
                  <div key={sub.id} className="mb-2">
                    <div className="px-2 py-1 text-caption font-semibold text-3">
                      {String(sub.order).padStart(2, '0')}_{sub.name}
                      {sub.conditionTag ? ` [${sub.conditionTag}]` : ''}
                    </div>
                    {[
                      ...sub.anchorViews.map((v) => v.mediaId),
                      ...sub.anchorViews.flatMap((v) => v.pins.flatMap((p) => p.mediaIds)),
                      ...sub.looseMediaIds,
                    ]
                      .filter((id, i, arr) => arr.indexOf(id) === i)
                      .map((id) => manifest.media[id])
                      .filter((m): m is MediaAssetMeta => Boolean(m) && !m.excluded)
                      .map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setActiveMediaId(m.id)}
                          className={`w-full text-left rounded-md px-2.5 py-1.5 text-aux truncate ${
                            activeMediaId === m.id ? 'bg-brand-weak text-1 font-medium' : 'text-2 hover:bg-surface-hover'
                          }`}
                        >
                          {m.role === 'overview' ? '[全景] ' : ''}
                          {m.caption || m.originalRelPath}
                        </button>
                      ))}
                  </div>
                ))}
          </div>
        </aside>

        {/* 中栏：无黑边画布与音视频播放 */}
        <section className="flex-1 min-w-0 surface-container border border-default rounded-lg flex flex-col min-h-0 overflow-hidden">
          {activeMedia?.kind === 'photo' && (
            <div className="px-3 py-2 border-b border-default flex items-center justify-between gap-2">
              <Segmented
                size="small"
                value={tool}
                onChange={(v) => {
                  setTool(v as CanvasTool);
                  setDraftStart(null);
                }}
                options={[
                  { label: '查看', value: 'view' },
                  { label: '拉尺寸线 (起点→终点)', value: 'dimension' },
                  ...(anchorView ? [{ label: '打/拖图钉', value: 'pin' }] : []),
                ]}
              />
              <span className="text-caption text-3">
                {activeMedia.originalBackupRelPath ? '当前显示：_originals 无损底片' : '当前显示：主目录原图'}
              </span>
            </div>
          )}

          <div
            className="flex-1 min-h-0 flex items-center justify-center p-4 overflow-auto"
            style={{ backgroundColor: 'var(--code-bg)' }}
          >
            {!activeMedia ? (
              <span className="text-3">请选择左侧素材</span>
            ) : !mediaUrl ? (
              <span className="text-3">正在加载媒体…</span>
            ) : activeMedia.kind === 'photo' ? (
              <div
                className="relative select-none"
                style={{ width: 'fit-content', maxWidth: '100%' }}
                onClick={handleStageClick}
                onPointerMove={(e) => {
                  if (!draggingPinRef.current || !manifest) return;
                  const pt = getNormCoords(e.clientX, e.clientY);
                  if (!pt) return;
                  setManifest(
                    updatePinMeta(manifest, draggingPinRef.current.anchorViewId, draggingPinRef.current.pinId, pt),
                  );
                  markDirty(activeMedia.id);
                }}
                onPointerUp={() => {
                  draggingPinRef.current = null;
                }}
              >
                <img
                  ref={imgRef}
                  src={mediaUrl}
                  alt={activeMedia.caption ?? activeMedia.originalRelPath}
                  draggable={false}
                  style={{ display: 'block', width: 'auto', maxWidth: '100%', maxHeight: '62vh', height: 'auto' }}
                />
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="pointer-events-none"
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
                >
                  {activeMedia.dimensions.map((d) => (
                    <g key={d.id}>
                      <line
                        x1={d.p1.xNorm * 100}
                        y1={d.p1.yNorm * 100}
                        x2={d.p2.xNorm * 100}
                        y2={d.p2.yNorm * 100}
                        stroke={FIELD_SURVEY_OVERLAY_PALETTE.strokeOuter}
                        strokeWidth="1.2"
                      />
                      <line
                        x1={d.p1.xNorm * 100}
                        y1={d.p1.yNorm * 100}
                        x2={d.p2.xNorm * 100}
                        y2={d.p2.yNorm * 100}
                        stroke={
                          d.confidence === 'pending_scale_read'
                            ? FIELD_SURVEY_OVERLAY_PALETTE.dimPending
                            : FIELD_SURVEY_OVERLAY_PALETTE.dimMeasured
                        }
                        strokeWidth="0.6"
                      />
                    </g>
                  ))}
                </svg>
                {draftStart && (
                  <span
                    className="pointer-events-none rounded-full"
                    style={{
                      position: 'absolute',
                      left: `${draftStart.xNorm * 100}%`,
                      top: `${draftStart.yNorm * 100}%`,
                      width: 12,
                      height: 12,
                      marginLeft: -6,
                      marginTop: -6,
                      background: FIELD_SURVEY_OVERLAY_PALETTE.dimDraft,
                      border: `2px solid ${FIELD_SURVEY_OVERLAY_PALETTE.ringStroke}`,
                    }}
                  />
                )}
                {anchorView?.pins.map((pin) => (
                  <button
                    key={pin.id}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedPinId(pin.id);
                    }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedPinId(pin.id);
                      if (tool === 'pin') {
                        draggingPinRef.current = { pinId: pin.id, anchorViewId: anchorView.id };
                      }
                    }}
                    className="rounded-full flex items-center justify-center font-bold text-caption"
                    style={{
                      position: 'absolute',
                      left: `${pin.xNorm * 100}%`,
                      top: `${pin.yNorm * 100}%`,
                      transform: 'translate(-50%, -50%)',
                      minWidth: 28,
                      height: 28,
                      padding: '0 6px',
                      background: pin.tags.includes('risk')
                        ? FIELD_SURVEY_OVERLAY_PALETTE.pinRisk
                        : FIELD_SURVEY_OVERLAY_PALETTE.pinDefault,
                      color: FIELD_SURVEY_OVERLAY_PALETTE.textLight,
                      border: `2px solid ${FIELD_SURVEY_OVERLAY_PALETTE.ringStroke}`,
                    }}
                  >
                    #{pin.number}
                  </button>
                ))}
              </div>
            ) : activeMedia.kind === 'video' ? (
              <video src={mediaUrl} controls style={{ maxWidth: '100%', maxHeight: '64vh' }} />
            ) : (
              <audio src={mediaUrl} controls style={{ width: '80%' }} />
            )}
          </div>

          {/* 底部常驻长录音播放器条 */}
          {manifest.recordings.length > 0 && (
            <div className="px-3 py-2 border-t border-default surface-inset flex items-center gap-3">
              <Select
                size="small"
                style={{ width: 220 }}
                value={activeRecId ?? undefined}
                onChange={(v) => setActiveRecId(v)}
                options={manifest.recordings.map((r) => ({
                  value: r.id,
                  label: `${r.title || r.originalRelPath}${r.needsCalibration ? ' (待校准)' : ''}`,
                }))}
              />
              {activeRecUrl && (
                <audio ref={recAudioRef} src={activeRecUrl} controls className="flex-1 h-8" />
              )}
            </div>
          )}
        </section>

        {/* 右栏：属性、图钉与尺寸精修面板 */}
        <aside className="w-80 shrink-0 surface-container border border-default rounded-lg overflow-y-auto p-3 space-y-4">
          {!activeMedia ? (
            <span className="text-3 text-caption">未选中素材</span>
          ) : (
            <>
              <div className="space-y-2">
                <div className="text-caption font-semibold text-3">素材归属与备注</div>
                <Select
                  size="small"
                  className="w-full"
                  value={activeMedia.subjectId ?? ''}
                  onChange={(val) => {
                    setManifest(assignMediaBatchToSubject(manifest, [activeMedia.id], val || undefined));
                    markDirty(activeMedia.id);
                  }}
                  options={[
                    { value: '', label: '待归位槽' },
                    ...manifest.subjects.map((s) => ({
                      value: s.id,
                      label: `${String(s.order).padStart(2, '0')}_${s.name}`,
                    })),
                  ]}
                />
                {activeMedia.kind === 'photo' && activeSubject && !anchorView && (
                  <Button
                    size="small"
                    block
                    onClick={() => {
                      setManifest(
                        promoteMediaToAnchorView(manifest, activeMedia.id, activeSubject.id, undefined, () =>
                          makeLocalId('view'),
                        ),
                      );
                      setTool('pin');
                      markDirty(activeMedia.id);
                    }}
                  >
                    设为本组全景基准图
                  </Button>
                )}
                <Select
                  mode="multiple"
                  size="small"
                  className="w-full"
                  placeholder="标签（风险/疑问/亮点）"
                  value={activeMedia.tags}
                  onChange={(tags) => updateMedia({ ...activeMedia, tags })}
                  options={TAG_OPTIONS}
                />
                <Input.TextArea
                  rows={2}
                  size="small"
                  placeholder="素材备注"
                  value={activeMedia.caption ?? ''}
                  onChange={(e) => updateMedia({ ...activeMedia, caption: e.target.value || undefined })}
                />
              </div>

              {/* 尺寸标线精修 */}
              {activeMedia.kind === 'photo' && (
                <div className="space-y-2 pt-3 border-t border-default">
                  <div className="text-caption font-semibold text-3">
                    尺寸标线 ({activeMedia.dimensions.length})
                  </div>
                  {activeMedia.dimensions.length === 0 ? (
                    <div className="text-caption text-3">切到「拉尺寸线」工具，点击起点和终点即可添加。</div>
                  ) : (
                    activeMedia.dimensions.map((d) => (
                      <div key={d.id} className="rounded border border-default surface-inset p-2 space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <Input
                            size="small"
                            placeholder="名称"
                            value={d.label ?? ''}
                            onChange={(e) =>
                              updateMedia({
                                ...activeMedia,
                                dimensions: activeMedia.dimensions.map((x) =>
                                  x.id === d.id ? { ...x, label: e.target.value || undefined } : x,
                                ),
                              })
                            }
                          />
                          <Tooltip title="删除标线">
                            <Button
                              size="small"
                              type="text"
                              icon={<DeleteOutlined />}
                              onClick={() =>
                                updateMedia({
                                  ...activeMedia,
                                  dimensions: activeMedia.dimensions.filter((x) => x.id !== d.id),
                                })
                              }
                            />
                          </Tooltip>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <InputNumber
                            size="small"
                            className="flex-1"
                            placeholder="待看尺读数"
                            value={d.value}
                            onChange={(val) =>
                              updateMedia({
                                ...activeMedia,
                                dimensions: activeMedia.dimensions.map((x) =>
                                  x.id === d.id
                                    ? {
                                        ...x,
                                        value: typeof val === 'number' ? val : null,
                                        confidence:
                                          typeof val === 'number' && x.confidence === 'pending_scale_read'
                                            ? 'measured'
                                            : typeof val !== 'number'
                                              ? 'pending_scale_read'
                                              : x.confidence,
                                      }
                                    : x,
                                ),
                              })
                            }
                          />
                          <Select
                            size="small"
                            style={{ width: 64 }}
                            value={d.unit}
                            onChange={(u) =>
                              updateMedia({
                                ...activeMedia,
                                dimensions: activeMedia.dimensions.map((x) =>
                                  x.id === d.id ? { ...x, unit: u } : x,
                                ),
                              })
                            }
                            options={UNIT_OPTIONS}
                          />
                        </div>
                        <Select
                          size="small"
                          className="w-full"
                          value={d.confidence}
                          onChange={(c) =>
                            updateMedia({
                              ...activeMedia,
                              dimensions: activeMedia.dimensions.map((x) =>
                                x.id === d.id ? { ...x, confidence: c } : x,
                              ),
                            })
                          }
                          options={CONF_OPTIONS}
                        />
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* 图钉编辑 */}
              {anchorView && selectedPin && (
                <div className="space-y-2 pt-3 border-t border-default">
                  <div className="flex items-center justify-between">
                    <span className="text-caption font-semibold text-3">
                      编辑图钉 #{selectedPin.number}
                    </span>
                    <Button
                      size="small"
                      type="text"
                      icon={<DeleteOutlined />}
                      onClick={() => {
                        setManifest({
                          ...manifest,
                          subjects: manifest.subjects.map((s) => ({
                            ...s,
                            anchorViews: s.anchorViews.map((v) =>
                              v.id === anchorView.id
                                ? { ...v, pins: v.pins.filter((p) => p.id !== selectedPin.id) }
                                : v,
                            ),
                          })),
                        });
                        setSelectedPinId(null);
                        markDirty(activeMedia.id);
                      }}
                    />
                  </div>
                  <Input
                    size="small"
                    placeholder="测点标题"
                    value={selectedPin.title ?? ''}
                    onChange={(e) => {
                      setManifest(updatePinMeta(manifest, anchorView.id, selectedPin.id, { title: e.target.value }));
                      markDirty(activeMedia.id);
                    }}
                  />
                  <Input.TextArea
                    rows={2}
                    size="small"
                    placeholder="补充说明"
                    value={selectedPin.note ?? ''}
                    onChange={(e) => {
                      setManifest(updatePinMeta(manifest, anchorView.id, selectedPin.id, { note: e.target.value }));
                      markDirty(activeMedia.id);
                    }}
                  />
                  <Select
                    mode="multiple"
                    size="small"
                    className="w-full"
                    value={selectedPin.tags}
                    onChange={(tags) => {
                      setManifest(updatePinMeta(manifest, anchorView.id, selectedPin.id, { tags }));
                      markDirty(activeMedia.id);
                    }}
                    options={TAG_OPTIONS}
                  />
                </div>
              )}
            </>
          )}
        </aside>
      </div>

      <FieldSurveyReportDrawer
        open={reportOpen}
        absDirPath={summary.absPath}
        reportFiles={summary.reportFiles}
        onClose={() => setReportOpen(false)}
      />
    </div>
  );
};

export default FieldSurveyInspector;
