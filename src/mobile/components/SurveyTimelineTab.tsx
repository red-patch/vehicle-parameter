import React, { useMemo, useState } from 'react';
import {
  formatHHmmss,
  formatOffsetMMSS,
  type MediaAssetMeta,
  type SurveyManifestV1,
  type SurveyPin,
  type TimelineBreakSuggestion,
} from '../../utils/fieldSurvey';
import { triggerHaptic } from '../survey/haptics';

interface SurveyTimelineTabProps {
  project: SurveyManifestV1;
  orderedMedia: MediaAssetMeta[];
  thumbs: Record<string, string>;
  breaks: TimelineBreakSuggestion[];
  onOpenMedia: (mediaId: string) => void;
  onSplitFromIndex: (orderedIds: string[], startIdx: number) => void;
  onReorder: (orderedIds: string[], fromIdx: number, toIdx: number) => void;
  onBatchAssign: (mediaIds: string[], subjectId: string | undefined, pinId?: string) => void;
  onBatchExclude: (mediaIds: string[], excluded: boolean) => void;
}

function formatClock(ms: number): string {
  const raw = formatHHmmss(ms);
  return `${raw.slice(0, 2)}:${raw.slice(2, 4)}:${raw.slice(4, 6)}`;
}

const SurveyTimelineTab: React.FC<SurveyTimelineTabProps> = ({
  project,
  orderedMedia,
  thumbs,
  breaks,
  onOpenMedia,
  onSplitFromIndex,
  onReorder,
  onBatchAssign,
  onBatchExclude,
}) => {
  const [batchMode, setBatchMode] = useState(false);
  const [sortMode, setSortMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetSubjectId, setTargetSubjectId] = useState<string>('');
  const [targetPinId, setTargetPinId] = useState<string>('');

  const orderedIds = useMemo(() => orderedMedia.map((m) => m.id), [orderedMedia]);
  const breakAfterId = useMemo(() => new Map(breaks.map((b) => [b.prevMediaId, b])), [breaks]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const targetSubject = project.subjects.find((s) => s.id === targetSubjectId);
  const availablePins: Array<{ pin: SurveyPin; viewTitle: string }> = [];
  if (targetSubject) {
    for (const v of targetSubject.anchorViews) {
      for (const p of v.pins) {
        availablePins.push({ pin: p, viewTitle: v.title });
      }
    }
  }

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    triggerHaptic('light');
  };

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds([]);
  };

  const handleApplyBatchAssign = () => {
    if (selectedIds.length === 0) return;
    onBatchAssign(selectedIds, targetSubjectId || undefined, targetPinId || undefined);
    triggerHaptic('medium');
    exitBatchMode();
  };

  if (orderedMedia.length === 0) {
    return (
      <section className="m-card" style={{ textAlign: 'center', padding: '26px 16px' }}>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>暂无素材</div>
        <div className="m-subtitle">
          点击上方「拍照片 / 拍视频」或「相册导入」批量选入现场素材，系统会自动按真实拍摄时间排轴并给出分段建议。
        </div>
      </section>
    );
  }

  return (
    <>
      <div className="m-survey-mode-bar">
        <button
          type="button"
          className={`m-chip ${batchMode ? 'm-chip-active' : ''}`}
          onClick={() => {
            setSortMode(false);
            if (batchMode) exitBatchMode();
            else setBatchMode(true);
          }}
        >
          {batchMode ? `退出批量 (${selectedIds.length})` : '批量编排'}
        </button>
        <button
          type="button"
          className={`m-chip ${sortMode ? 'm-chip-active' : ''}`}
          onClick={() => {
            if (batchMode) exitBatchMode();
            setSortMode((v) => !v);
          }}
        >
          {sortMode ? '完成排序' : '调整顺序'}
        </button>
        {batchMode && (
          <button
            type="button"
            className="m-chip"
            onClick={() =>
              setSelectedIds(selectedIds.length === orderedIds.length ? [] : [...orderedIds])
            }
          >
            {selectedIds.length === orderedIds.length ? '全不选' : '全选'}
          </button>
        )}
      </div>

      <div className="m-survey-timeline">
        {orderedMedia.map((item, idx) => {
          const brk = breakAfterId.get(item.id);
          const sub = project.subjects.find((s) => s.id === item.subjectId);
          const isChecked = selectedSet.has(item.id);

          return (
            <React.Fragment key={item.id}>
              <div className="m-survey-media-row">
                {batchMode && (
                  <button
                    type="button"
                    className={`m-survey-check-dot ${isChecked ? 'm-survey-check-dot-active' : ''}`}
                    aria-label={isChecked ? '取消选中' : '选中'}
                    onClick={() => toggleSelect(item.id)}
                  >
                    {isChecked ? '✓' : ''}
                  </button>
                )}

                <button
                  type="button"
                  className={`m-card m-survey-media-card ${item.excluded ? 'm-survey-media-excluded' : ''}`}
                  onClick={() => (batchMode ? toggleSelect(item.id) : onOpenMedia(item.id))}
                >
                  <div className="m-survey-thumb">
                    {item.kind === 'photo' && thumbs[item.id] ? (
                      <img src={thumbs[item.id]} alt="" />
                    ) : (
                      <span>
                        {item.kind === 'video' ? '视频' : item.kind === 'audio' ? '语音' : '图'}
                      </span>
                    )}
                  </div>
                  <div className="m-survey-media-info">
                    <div className="m-survey-media-top">
                      <span className="m-survey-time">
                        {item.capturedTimeSource === 'file_mtime' ? '时间待考' : formatClock(item.capturedAtMs)}
                      </span>
                      {sub ? (
                        <span className="m-survey-badge">{sub.name}</span>
                      ) : (
                        <span className="m-survey-badge">待归位</span>
                      )}
                      {item.role === 'overview' && <span className="m-survey-badge m-survey-badge-ok">全景</span>}
                      {item.extractedFromVideo && <span className="m-survey-badge">截帧</span>}
                      {item.dimensions.length > 0 && (
                        <span className="m-survey-badge m-survey-badge-ok">{item.dimensions.length} 尺寸</span>
                      )}
                      {item.recordingAnchor && (
                        <span className="m-survey-badge">
                          🎙 {formatOffsetMMSS(item.recordingAnchor.offsetSec)}
                        </span>
                      )}
                      {item.excluded && <span className="m-survey-badge m-survey-badge-warn">废片</span>}
                    </div>
                    <div className="m-subtitle" style={{ marginTop: 4 }}>
                      {item.caption || item.originalRelPath}
                    </div>
                  </div>
                </button>

                {sortMode && (
                  <div className="m-survey-sort-controls">
                    <button
                      type="button"
                      className="m-survey-sort-btn"
                      disabled={idx === 0}
                      aria-label="上移"
                      onClick={() => onReorder(orderedIds, idx, idx - 1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="m-survey-sort-btn"
                      disabled={idx === orderedMedia.length - 1}
                      aria-label="下移"
                      onClick={() => onReorder(orderedIds, idx, idx + 1)}
                    >
                      ↓
                    </button>
                  </div>
                )}
              </div>

              {!batchMode && !sortMode && brk && (
                <div className="m-survey-break-card">
                  <span>
                    检测到
                    {brk.reason === 'time_gap'
                      ? `间隔 ${Math.round(brk.timeGapSec / 60)} 分钟`
                      : brk.reason === 'geo_jump'
                        ? `位移 ${brk.distanceMeters} 米`
                        : `间隔 ${Math.round(brk.timeGapSec / 60)} 分钟且位移 ${brk.distanceMeters} 米`}
                  </span>
                  <button
                    type="button"
                    className="m-btn m-btn-ghost"
                    onClick={() => onSplitFromIndex(orderedIds, idx + 1)}
                  >
                    在此切段建新组
                  </button>
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>

      {/* 批量编排浮动底栏 */}
      {batchMode && selectedIds.length > 0 && (
        <div className="m-survey-batch-bar" role="region" aria-label="批量操作">
          <div className="m-survey-input-row">
            <select
              className="m-survey-select"
              style={{ flex: 1, width: 'auto' }}
              value={targetSubjectId}
              onChange={(e) => {
                setTargetSubjectId(e.target.value);
                setTargetPinId('');
              }}
            >
              <option value="">移至：待归位槽</option>
              {project.subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  移至：{String(s.order).padStart(2, '0')}_{s.name}
                </option>
              ))}
            </select>
            {availablePins.length > 0 && (
              <select
                className="m-survey-select"
                style={{ width: 112 }}
                value={targetPinId}
                onChange={(e) => setTargetPinId(e.target.value)}
              >
                <option value="">不挂图钉</option>
                {availablePins.map(({ pin }) => (
                  <option key={pin.id} value={pin.id}>
                    #{pin.number}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="m-survey-actions">
            <button
              type="button"
              className="m-btn m-btn-ghost"
              onClick={() => {
                onBatchExclude(selectedIds, true);
                exitBatchMode();
              }}
            >
              标废片 ({selectedIds.length})
            </button>
            <button type="button" className="m-btn m-btn-primary" onClick={handleApplyBatchAssign}>
              应用归组 ({selectedIds.length})
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export default SurveyTimelineTab;
