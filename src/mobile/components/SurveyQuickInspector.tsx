import React, { useEffect, useRef, useState } from 'react';
import {
  buildMediaDisplayTitle,
  formatDurationCompact,
  formatOffsetMMSS,
  formatTimeParts,
  type MediaAssetMeta,
  type RecordingMark,
  type RecordingTrackMeta,
  type SurveyFindingTag,
  type SurveyManifestV1,
  type UnifiedTimelineEntry,
} from '../../utils/fieldSurvey';
import { readMediaBlob } from '../survey/mediaVault';
import { createId } from '../survey/surveyStore';
import { triggerHaptic } from '../survey/haptics';
import { IconBookmark, IconFlag, IconMic, IconPhoto, IconPlay, IconPlus, IconSliders, IconTrash, IconVideo } from './Icons';

interface SurveyQuickInspectorProps {
  project: SurveyManifestV1;
  selectedEntry: UnifiedTimelineEntry | null;
  thumbs: Record<string, string>;
  timestampedPhotos: MediaAssetMeta[];
  onOpenFullAnnotator: (mediaId: string) => void;
  onUpdateMedia: (updated: MediaAssetMeta) => void;
  onUpdateRecording: (recId: string, patch: { title?: string; marks?: RecordingMark[] }) => void;
  onDeleteRecording?: (recId: string) => void;
  onAssignSubject: (mediaId: string, subjectId: string | undefined, pinId?: string) => void;
  onSetAsAnchorView: (mediaId: string, subjectId: string) => void;
  onAddSubject: (name: string, conditionTag: string) => void;
  onCalibrateRecording: (recId: string, photoCapturedAtMs: number) => void;
  onSelectMediaId: (mediaId: string) => void;
}

const FINDING_TAGS: Array<{ key: SurveyFindingTag; label: string }> = [
  { key: 'risk', label: '风险' },
  { key: 'question', label: '疑问' },
  { key: 'highlight', label: '亮点' },
];

function useVaultObjectUrl(projectId: string, key: string | null): string | null {
  const [urlState, setUrlState] = useState<{ key: string; url: string } | null>(null);

  useEffect(() => {
    if (!key) return;
    let alive = true;
    let created: string | null = null;
    void readMediaBlob(projectId, key).then((blob) => {
      if (!blob || !alive) return;
      created = URL.createObjectURL(blob);
      setUrlState({ key, url: created });
    });
    return () => {
      alive = false;
      if (created) URL.revokeObjectURL(created);
    };
  }, [projectId, key]);

  if (!key || !urlState || urlState.key !== key) return null;
  return urlState.url;
}

const MediaInspectorBody: React.FC<{
  project: SurveyManifestV1;
  item: MediaAssetMeta;
  thumb?: string;
  onOpenFullAnnotator: (mediaId: string) => void;
  onUpdateMedia: (updated: MediaAssetMeta) => void;
  onAssignSubject: (mediaId: string, subjectId: string | undefined, pinId?: string) => void;
  onSetAsAnchorView: (mediaId: string, subjectId: string) => void;
  onAddSubject: (name: string, conditionTag: string) => void;
}> = ({
  project,
  item,
  thumb,
  onOpenFullAnnotator,
  onUpdateMedia,
  onAssignSubject,
  onSetAsAnchorView,
  onAddSubject,
}) => {
  const [captionDraft, setCaptionDraft] = useState(item.caption ?? '');
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const mediaUrl = useVaultObjectUrl(project.id, item.id);

  const timeParts = formatTimeParts(item.capturedAtMs);
  const currentSubject = project.subjects.find((s) => s.id === item.subjectId);
  const isAnchorView = project.subjects.some((s) => s.anchorViews.some((v) => v.mediaId === item.id));
  const availablePins = currentSubject
    ? currentSubject.anchorViews.flatMap((v) => v.pins.map((pin) => ({ pin, viewTitle: v.title })))
    : [];

  const commitCaption = () => {
    const trimmed = captionDraft.trim();
    if (trimmed === (item.caption ?? '')) return;
    onUpdateMedia({ ...item, caption: trimmed || undefined });
  };

  const toggleTag = (tag: SurveyFindingTag) => {
    const exists = item.tags.includes(tag);
    const nextTags = exists ? item.tags.filter((t) => t !== tag) : [...item.tags, tag];
    onUpdateMedia({ ...item, tags: nextTags });
    triggerHaptic('light');
  };

  const handleQuickAddGroup = () => {
    const name = newGroupName.trim();
    if (!name) return;
    onAddSubject(name, '');
    setNewGroupName('');
    setShowNewGroup(false);
  };

  const previewSrc = mediaUrl ?? thumb ?? null;
  const kindLabel = item.kind === 'photo' ? '照片' : item.kind === 'video' ? '视频' : '短语音';
  const kindClass =
    item.kind === 'photo'
      ? 'm-survey-type-photo'
      : item.kind === 'video'
        ? 'm-survey-type-video'
        : 'm-survey-type-audio';

  return (
    <div className="m-insp-body">
      {/* 顶部媒体预览舞台 */}
      {item.kind === 'photo' && (
        <div className="m-insp-stage">
          {previewSrc ? (
            <img src={previewSrc} alt={buildMediaDisplayTitle(item)} className="m-insp-stage-img" />
          ) : (
            <div className="m-insp-stage-placeholder">
              <IconPhoto size={28} />
              <span>暂未读取到原图预览</span>
            </div>
          )}
          <div className="m-insp-stage-badges">
            <span className={`m-survey-badge ${kindClass}`}>{kindLabel}</span>
            {isAnchorView && <span className="m-survey-badge m-survey-badge-ok">全景基准</span>}
            {item.dimensions.length > 0 && (
              <span className="m-survey-badge m-survey-badge-ok">{item.dimensions.length} 尺寸</span>
            )}
            {item.excluded && <span className="m-survey-badge m-survey-badge-warn">废片</span>}
          </div>
          <button
            type="button"
            className="m-insp-stage-cta"
            onClick={() => onOpenFullAnnotator(item.id)}
          >
            <IconSliders size={13} />
            <span>全屏标注</span>
          </button>
        </div>
      )}

      {item.kind === 'video' && (
        <div className="m-insp-stage">
          {mediaUrl ? (
            <video src={mediaUrl} controls playsInline className="m-insp-stage-video" />
          ) : (
            <div className="m-insp-stage-placeholder">
              <IconVideo size={28} />
              <span>视频就绪，点击下方全屏截帧</span>
            </div>
          )}
          <div className="m-insp-stage-badges">
            <span className={`m-survey-badge ${kindClass}`}>{kindLabel}</span>
            {item.durationSec ? (
              <span className="m-survey-badge m-insp-mono">{formatDurationCompact(item.durationSec)}</span>
            ) : null}
          </div>
        </div>
      )}

      {item.kind === 'audio' && (
        <div className="m-insp-audio-head">
          <div className="m-insp-audio-title">
            <span className="m-survey-capture-icon m-survey-type-audio">
              <IconMic size={16} />
            </span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="m-insp-title">{buildMediaDisplayTitle(item)}</div>
              <div className="m-subtitle">
                短语音备注
                {item.durationSec ? ` · ${formatDurationCompact(item.durationSec)}` : ''}
              </div>
            </div>
          </div>
          {mediaUrl && <audio src={mediaUrl} controls className="m-survey-audio-player" />}
        </div>
      )}

      {/* 标题与时间元数据 */}
      <div className="m-insp-meta-head">
        {item.kind !== 'audio' && (
          <div className="m-insp-title">{buildMediaDisplayTitle(item)}</div>
        )}
        <div className="m-insp-meta-line">
          <span className="m-insp-mono">
            {item.capturedTimeSource === 'file_mtime' ? '时间待考' : timeParts.full}
          </span>
          <span className="m-insp-file">{item.originalRelPath}</span>
          {item.recordingAnchor && (
            <span className="m-survey-badge m-survey-type-audio">
              <IconMic size={10} />
              <span style={{ marginLeft: 3 }}>{formatOffsetMMSS(item.recordingAnchor.offsetSec)}</span>
            </span>
          )}
        </div>
      </div>

      {/* 备注就地编辑 */}
      <div className="m-insp-section">
        <label className="m-insp-label" htmlFor={`insp-cap-${item.id}`}>
          现场备注
        </label>
        <input
          id={`insp-cap-${item.id}`}
          type="text"
          className="m-survey-input m-insp-input"
          placeholder="写明拍摄部位或发现，失焦自动保存"
          value={captionDraft}
          onChange={(e) => setCaptionDraft(e.target.value)}
          onBlur={commitCaption}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur();
            }
          }}
        />
      </div>

      {/* 归属分组一键编排 */}
      <div className="m-insp-section">
        <div className="m-insp-label-row">
          <span className="m-insp-label">归属分组</span>
          <button
            type="button"
            className="m-insp-inline-btn"
            onClick={() => setShowNewGroup((v) => !v)}
          >
            <IconPlus size={12} /> 新建分组
          </button>
        </div>

        <div className="m-insp-pill-wrap">
          <button
            type="button"
            className={`m-chip ${!item.subjectId ? 'm-chip-active' : ''}`}
            onClick={() => {
              onAssignSubject(item.id, undefined, undefined);
              triggerHaptic('light');
            }}
          >
            待归位
          </button>
          {project.subjects.map((sub) => (
            <button
              key={sub.id}
              type="button"
              className={`m-chip ${item.subjectId === sub.id ? 'm-chip-active' : ''}`}
              onClick={() => {
                onAssignSubject(item.id, sub.id, undefined);
                triggerHaptic('light');
              }}
            >
              {sub.name}
            </button>
          ))}
        </div>

        {showNewGroup && (
          <div className="m-survey-input-row" style={{ marginTop: 8 }}>
            <input
              type="text"
              className="m-survey-input m-insp-input"
              placeholder="如 2号卸货口"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleQuickAddGroup();
              }}
            />
            <button type="button" className="m-btn m-btn-primary" onClick={handleQuickAddGroup}>
              创建
            </button>
          </div>
        )}

        {availablePins.length > 0 && (
          <div className="m-insp-pin-row">
            <span className="m-subtitle">挂图钉</span>
            <button
              type="button"
              className={`m-chip m-insp-chip-sm ${!item.pinId ? 'm-chip-active' : ''}`}
              onClick={() => onAssignSubject(item.id, item.subjectId, undefined)}
            >
              不挂
            </button>
            {availablePins.map(({ pin }) => (
              <button
                key={pin.id}
                type="button"
                className={`m-chip m-insp-chip-sm ${item.pinId === pin.id ? 'm-chip-active' : ''}`}
                onClick={() => onAssignSubject(item.id, item.subjectId, pin.id)}
              >
                #{pin.number}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 发现标记 */}
      <div className="m-insp-section">
        <span className="m-insp-label">发现标记</span>
        <div className="m-insp-pill-wrap">
          {FINDING_TAGS.map((t) => {
            const active = item.tags.includes(t.key);
            const activeCls =
              t.key === 'risk'
                ? 'm-insp-tag-risk'
                : t.key === 'highlight'
                  ? 'm-insp-tag-ok'
                  : 'm-chip-active';
            return (
              <button
                key={t.key}
                type="button"
                className={`m-chip ${active ? activeCls : ''}`}
                onClick={() => toggleTag(t.key)}
              >
                {t.key === 'risk' && <IconFlag size={12} />}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 底部动作栏 */}
      <div className="m-insp-actions">
        {item.kind === 'photo' && item.subjectId && !isAnchorView && (
          <button
            type="button"
            className="m-btn"
            onClick={() => onSetAsAnchorView(item.id, item.subjectId!)}
          >
            设为全景图
          </button>
        )}
        <button
          type="button"
          className="m-btn m-btn-ghost"
          onClick={() => onUpdateMedia({ ...item, excluded: !item.excluded })}
        >
          {item.excluded ? '恢复素材' : '标废片'}
        </button>
        <button
          type="button"
          className="m-btn m-btn-primary m-insp-cta-primary"
          onClick={() => onOpenFullAnnotator(item.id)}
        >
          {item.kind === 'video' ? '截帧与标注' : item.kind === 'audio' ? '打开详情' : '打图钉 · 量尺寸'}
        </button>
      </div>
    </div>
  );
};

const RecordingInspectorBody: React.FC<{
  project: SurveyManifestV1;
  recording: RecordingTrackMeta;
  thumbs: Record<string, string>;
  timestampedPhotos: MediaAssetMeta[];
  onUpdateRecording: (recId: string, patch: { title?: string; marks?: RecordingMark[] }) => void;
  onDeleteRecording?: (recId: string) => void;
  onCalibrateRecording: (recId: string, photoCapturedAtMs: number) => void;
  onSelectMediaId: (mediaId: string) => void;
}> = ({
  project,
  recording,
  thumbs,
  timestampedPhotos,
  onUpdateRecording,
  onDeleteRecording,
  onCalibrateRecording,
  onSelectMediaId,
}) => {
  const isDirect = recording.timeSource === 'app_capture';
  const [titleDraft, setTitleDraft] = useState(recording.title || recording.originalRelPath);
  const [showCalib, setShowCalib] = useState(!isDirect && Boolean(recording.needsCalibration));
  const [newMarkLabel, setNewMarkLabel] = useState('');
  const [newMarkTag, setNewMarkTag] = useState<SurveyFindingTag>('highlight');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrl = useVaultObjectUrl(project.id, recording.id);
  const linkedPhotos = Object.values(project.media)
    .filter((m) => m.recordingAnchor?.recordingId === recording.id)
    .sort((a, b) => a.capturedAtMs - b.capturedAtMs);
  const sortedMarks = [...(recording.marks ?? [])].sort((a, b) => a.offsetSec - b.offsetSec);

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === (recording.title || recording.originalRelPath)) return;
    onUpdateRecording(recording.id, { title: trimmed });
  };

  const handleSeekToMark = (offsetSec: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, offsetSec);
    void el.play().catch(() => undefined);
  };

  const handleAddMarkAtCursor = () => {
    const offsetSec = Math.max(0, Math.round((audioRef.current?.currentTime ?? 0) * 10) / 10);
    const label = newMarkLabel.trim() || (newMarkTag === 'risk' ? '风险点' : newMarkTag === 'question' ? '待确认' : '重点');
    const nextMark: RecordingMark = {
      id: createId('mrk'),
      offsetSec,
      label,
      tag: newMarkTag,
      createdAtMs: Date.now(),
    };
    onUpdateRecording(recording.id, { marks: [...(recording.marks ?? []), nextMark] });
    setNewMarkLabel('');
    triggerHaptic('light');
  };

  return (
    <div className="m-insp-body">
      <div className="m-insp-audio-head">
        <div className="m-insp-audio-title">
          <span className="m-survey-capture-icon m-survey-type-audio">
            <IconMic size={17} />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="m-insp-title">{recording.title || recording.originalRelPath}</div>
            <div className="m-subtitle m-insp-mono">
              {formatTimeParts(recording.startedAtMs).full} ~ {formatTimeParts(recording.endedAtMs).full}
              {recording.durationSec > 0 ? ` · ${formatDurationCompact(recording.durationSec)}` : ''}
            </div>
          </div>
          {isDirect ? (
            <span className="m-survey-badge m-survey-type-audio">直录精确</span>
          ) : (
            recording.needsCalibration && (
              <span className="m-survey-badge m-survey-badge-warn">待校准</span>
            )
          )}
        </div>
        {audioUrl ? (
          <audio ref={audioRef} src={audioUrl} controls className="m-survey-audio-player" />
        ) : (
          <div className="m-subtitle" style={{ marginTop: 8 }}>
            当前预览环境未缓存音频原文件，真实录音导入或直录后可直接播放与跳转标记。
          </div>
        )}
      </div>

      <div className="m-insp-section">
        <label className="m-insp-label" htmlFor={`insp-rec-title-${recording.id}`}>
          录音标题
        </label>
        <input
          id={`insp-rec-title-${recording.id}`}
          type="text"
          className="m-survey-input m-insp-input"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      </div>

      <div className="m-insp-section">
        <div className="m-insp-label-row">
          <span className="m-insp-label">重点时间戳标记（{sortedMarks.length}）</span>
        </div>
        {sortedMarks.length > 0 && (
          <div className="m-insp-mark-list">
            {sortedMarks.map((m) => (
              <button
                key={m.id}
                type="button"
                className="m-insp-mark-item"
                onClick={() => handleSeekToMark(m.offsetSec)}
              >
                <span className="m-insp-mark-time m-insp-mono">
                  <IconPlay size={10} />
                  <span>{formatOffsetMMSS(m.offsetSec)}</span>
                </span>
                <span className="m-insp-mark-label">{m.label}</span>
                {m.tag && (
                  <span
                    className={`m-survey-badge ${
                      m.tag === 'risk' ? 'm-survey-badge-risk' : m.tag === 'highlight' ? 'm-survey-badge-ok' : ''
                    }`}
                  >
                    {m.tag === 'risk' ? '风险' : m.tag === 'highlight' ? '重点' : '疑问'}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        <div className="m-insp-mark-add">
          <input
            type="text"
            className="m-survey-input m-insp-input"
            placeholder="在当前播放点补充标记"
            value={newMarkLabel}
            onChange={(e) => setNewMarkLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddMarkAtCursor();
            }}
          />
          <button
            type="button"
            className={`m-chip m-insp-chip-sm ${newMarkTag === 'risk' ? 'm-insp-tag-risk' : 'm-chip-active'}`}
            onClick={() => setNewMarkTag((t) => (t === 'highlight' ? 'risk' : t === 'risk' ? 'question' : 'highlight'))}
          >
            <IconBookmark size={11} />
            <span>{newMarkTag === 'risk' ? '风险' : newMarkTag === 'question' ? '疑问' : '重点'}</span>
          </button>
          <button type="button" className="m-btn m-btn-sm" onClick={handleAddMarkAtCursor}>
            加点
          </button>
        </div>
      </div>

      <div className="m-insp-section">
        <div className="m-insp-label-row">
          <span className="m-insp-label">{isDirect ? '时间来源与复核' : '起点对齐校准'}</span>
          <button
            type="button"
            className="m-insp-inline-btn"
            onClick={() => setShowCalib((v) => !v)}
          >
            {showCalib ? '收起' : isDirect ? '手动校准' : '选择参照照片'}
          </button>
        </div>
        {isDirect && !showCalib && (
          <div className="m-subtitle">
            工具直录已写入精确起止时间戳{recording.interruptedReason === 'background_auto_saved' ? '（切后台已自动安全封口）' : ''}。
          </div>
        )}
        {showCalib && (
          <div className="m-insp-pill-wrap">
            {timestampedPhotos.length === 0 ? (
              <span className="m-subtitle">请先导入至少一张带 EXIF 时间的照片</span>
            ) : (
              timestampedPhotos.slice(0, 10).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="m-chip m-insp-chip-sm"
                  onClick={() => onCalibrateRecording(recording.id, p.capturedAtMs)}
                >
                  对齐 {formatTimeParts(p.capturedAtMs).full} ({p.caption || p.originalRelPath})
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div className="m-insp-section">
        <span className="m-insp-label">时段内关联素材（{linkedPhotos.length}）</span>
        {linkedPhotos.length === 0 ? (
          <div className="m-subtitle">这段录音覆盖区间内暂无匹配素材。</div>
        ) : (
          <div className="m-insp-linked-list">
            {linkedPhotos.map((p) => (
              <button
                key={p.id}
                type="button"
                className="m-insp-linked-item"
                onClick={() => onSelectMediaId(p.id)}
              >
                <div className="m-insp-linked-thumb">
                  {thumbs[p.id] ? (
                    <img src={thumbs[p.id]} alt="" />
                  ) : p.kind === 'video' ? (
                    <IconVideo size={14} />
                  ) : p.kind === 'audio' ? (
                    <IconMic size={14} />
                  ) : (
                    <IconPhoto size={14} />
                  )}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="m-insp-linked-name">{buildMediaDisplayTitle(p)}</div>
                  <div className="m-subtitle m-insp-mono">
                    偏移 {formatOffsetMMSS(p.recordingAnchor?.offsetSec ?? 0)} · {p.originalRelPath}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
      {onDeleteRecording && (
        <div className="m-insp-actions">
          <button
            type="button"
            className="m-btn m-btn-danger m-btn-sm"
            onClick={() => onDeleteRecording(recording.id)}
          >
            <IconTrash size={13} />
            <span>删除录音</span>
          </button>
        </div>
      )}
    </div>
  );
};

const SurveyQuickInspector: React.FC<SurveyQuickInspectorProps> = ({
  project,
  selectedEntry,
  thumbs,
  timestampedPhotos,
  onOpenFullAnnotator,
  onUpdateMedia,
  onUpdateRecording,
  onDeleteRecording,
  onAssignSubject,
  onSetAsAnchorView,
  onAddSubject,
  onCalibrateRecording,
  onSelectMediaId,
}) => {
  if (!selectedEntry) {
    return (
      <aside className="m-survey-inspector" aria-label="素材编排检查器">
        <div className="m-insp-empty">
          <div className="m-insp-title">点选左侧时间轴条目</div>
          <div className="m-subtitle">
            在这里即时预览照片、播放录音、修改备注、快速归组与标记风险，无需反复开关弹窗。
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside className="m-survey-inspector" aria-label="素材编排检查器">
      {selectedEntry.entryType === 'media' ? (
        <MediaInspectorBody
          key={selectedEntry.key}
          project={project}
          item={selectedEntry.media}
          thumb={thumbs[selectedEntry.media.id]}
          onOpenFullAnnotator={onOpenFullAnnotator}
          onUpdateMedia={onUpdateMedia}
          onAssignSubject={onAssignSubject}
          onSetAsAnchorView={onSetAsAnchorView}
          onAddSubject={onAddSubject}
        />
      ) : (
        <RecordingInspectorBody
          key={selectedEntry.key}
          project={project}
          recording={selectedEntry.recording}
          thumbs={thumbs}
          timestampedPhotos={timestampedPhotos}
          onUpdateRecording={onUpdateRecording}
          onDeleteRecording={onDeleteRecording}
          onCalibrateRecording={onCalibrateRecording}
          onSelectMediaId={onSelectMediaId}
        />
      )}
    </aside>
  );
};

export default SurveyQuickInspector;
