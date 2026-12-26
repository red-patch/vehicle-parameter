import React from 'react';
import {
  buildMediaDisplayTitle,
  formatDurationCompact,
  formatOffsetMMSS,
  formatTimeParts,
  type MediaAssetMeta,
  type SurveySubject,
  type TimelineBreakSuggestion,
  type UnifiedTimelineEntry,
} from '../../utils/fieldSurvey';
import { IconCheck, IconMic, IconPause, IconPhoto, IconPlay, IconSliders } from './Icons';

const WAVE_HEIGHTS = [38, 72, 54, 96, 62, 82, 46];

interface SurveyTimelineRowProps {
  entry: UnifiedTimelineEntry;
  entryIndex: number;
  subject?: SurveySubject;
  isOverview: boolean;
  isSelected: boolean;
  isWideLayout: boolean;
  batchMode: boolean;
  sortMode: boolean;
  totalMediaCount: number;
  isChecked: boolean;
  isPlaying: boolean;
  thumb?: string;
  brk?: TimelineBreakSuggestion;
  expandedCalibRecId: string | null;
  timestampedPhotos: MediaAssetMeta[];
  orderedIds: string[];
  onSelectEntry: (entry: UnifiedTimelineEntry) => void;
  onToggleCalibRec: (recId: string) => void;
  onTogglePlayAudio: (entryKey: string, blobKey: string) => void;
  onToggleSelect: (mediaId: string) => void;
  onOpenMedia: (mediaId: string) => void;
  onReorder: (orderedIds: string[], fromIdx: number, toIdx: number) => void;
  onSplitFromIndex: (orderedIds: string[], startIdx: number) => void;
  onCalibrateRecording: (recId: string, photoCapturedAtMs: number) => void;
}

const DateDivider: React.FC<{ dayKey: string; isCrossDay: boolean }> = ({ dayKey, isCrossDay }) => (
  <div className="m-tl-date-row">
    <div className="m-tl-date-spacer" />
    <div className="m-tl-axis">
      <span className="m-tl-date-node" />
    </div>
    <div className="m-tl-date-label">
      <span>{dayKey}</span>
      {isCrossDay && <span className="m-tl-date-tag">跨日</span>}
      <span className="m-tl-date-rule" />
    </div>
  </div>
);

const SurveyTimelineRow: React.FC<SurveyTimelineRowProps> = ({
  entry,
  entryIndex,
  subject,
  isOverview,
  isSelected,
  isWideLayout,
  batchMode,
  sortMode,
  totalMediaCount,
  isChecked,
  isPlaying,
  thumb,
  brk,
  expandedCalibRecId,
  timestampedPhotos,
  orderedIds,
  onSelectEntry,
  onToggleCalibRec,
  onTogglePlayAudio,
  onToggleSelect,
  onOpenMedia,
  onReorder,
  onSplitFromIndex,
  onCalibrateRecording,
}) => {
  if (entry.entryType === 'recording') {
    const rec = entry.recording;
    const startParts = formatTimeParts(rec.startedAtMs);
    const endParts = formatTimeParts(rec.endedAtMs);
    const showCalibHere = !isWideLayout && expandedCalibRecId === rec.id;

    const handleActivate = () => {
      onSelectEntry(entry);
      if (!isWideLayout) onToggleCalibRec(rec.id);
    };

    return (
      <>
        {entry.isDayStart && <DateDivider dayKey={entry.dayKey} isCrossDay={entryIndex > 0} />}

        <div className="m-tl-row" role="listitem">
          <div className="m-tl-time">
            <span className="m-tl-hm">{startParts.hm}</span>
            <span className="m-tl-sec">~{endParts.hm}</span>
          </div>

          <div className="m-tl-axis">
            <span className={`m-tl-dot m-tl-dot-audio ${isSelected ? 'm-tl-dot-active' : ''}`} />
          </div>

          <div className="m-tl-card-wrap">
            <div
              role="button"
              tabIndex={0}
              data-survey-recording={rec.id}
              className={`m-tl-card m-tl-card-audio ${isSelected ? 'm-tl-card-selected' : ''}`}
              onClick={handleActivate}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleActivate();
                }
              }}
            >
              <button
                type="button"
                className={`m-tl-play-btn ${isPlaying ? 'm-tl-play-btn-active' : ''}`}
                aria-label={isPlaying ? '暂停录音' : '播放录音'}
                onClick={(e) => {
                  e.stopPropagation();
                  onTogglePlayAudio(entry.key, rec.id);
                }}
              >
                {isPlaying ? <IconPause size={15} /> : <IconPlay size={15} />}
              </button>

              <div className="m-tl-body">
                <div className="m-tl-head">
                  <span className="m-tl-title">{rec.title || rec.originalRelPath}</span>
                  {rec.durationSec > 0 && (
                    <span className="m-tl-dur m-insp-mono">{formatDurationCompact(rec.durationSec)}</span>
                  )}
                </div>
                <div className="m-tl-sub">
                  <span className="m-survey-badge m-survey-type-audio">
                    {rec.timeSource === 'app_capture' ? '直录' : '长录音'}
                  </span>
                  <span className={`m-tl-wave ${isPlaying ? 'm-tl-wave-playing' : ''}`} aria-hidden="true">
                    {WAVE_HEIGHTS.map((h, i) => (
                      <i key={i} style={{ height: `${h}%` }} />
                    ))}
                  </span>
                  <span className="m-tl-meta-text">关联 {entry.linkedPhotoCount} 条素材</span>
                  {rec.marks && rec.marks.length > 0 && (
                    <span
                      className={`m-survey-badge ${
                        rec.marks.some((m) => m.tag === 'risk')
                          ? 'm-survey-badge-risk'
                          : 'm-survey-badge-ok'
                      }`}
                    >
                      {rec.marks.length} 标记
                    </span>
                  )}
                  {rec.interruptedReason === 'background_auto_saved' && (
                    <span className="m-survey-badge">自动封口</span>
                  )}
                  {rec.needsCalibration && <span className="m-survey-badge m-survey-badge-warn">待校准</span>}
                </div>
              </div>
            </div>

            {showCalibHere && (
              <div className="m-tl-inline-calib">
                <div className="m-subtitle">选择一张参照照片对齐录音起点：</div>
                <div className="m-insp-pill-wrap">
                  {timestampedPhotos.length === 0 ? (
                    <span className="m-subtitle">暂无带 EXIF 时间的照片</span>
                  ) : (
                    timestampedPhotos.slice(0, 8).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="m-chip m-insp-chip-sm"
                        onClick={() => onCalibrateRecording(rec.id, p.capturedAtMs)}
                      >
                        {formatTimeParts(p.capturedAtMs).full} · {buildMediaDisplayTitle(p)}
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </>
    );
  }

  const item = entry.media;
  const mediaIdx = entry.mediaIndex;
  const timeParts = formatTimeParts(item.capturedAtMs);
  const hasRisk = item.tags.includes('risk');
  const dotClass =
    item.kind === 'photo' ? 'm-tl-dot-photo' : item.kind === 'video' ? 'm-tl-dot-video' : 'm-tl-dot-audio';
  const typeBadgeClass =
    item.kind === 'photo'
      ? 'm-survey-type-photo'
      : item.kind === 'video'
        ? 'm-survey-type-video'
        : 'm-survey-type-audio';
  const typeLabel = item.kind === 'photo' ? '照片' : item.kind === 'video' ? '视频' : '短语音';

  const handleActivate = () => {
    if (batchMode) onToggleSelect(item.id);
    else if (isWideLayout) onSelectEntry(entry);
    else onOpenMedia(item.id);
  };

  return (
    <>
      {entry.isDayStart && <DateDivider dayKey={entry.dayKey} isCrossDay={entryIndex > 0} />}

      <div className="m-tl-row" role="listitem">
        <div className="m-tl-time">
          {item.capturedTimeSource === 'file_mtime' ? (
            <span className="m-tl-sec">待考</span>
          ) : (
            <>
              <span className="m-tl-hm">{timeParts.hm}</span>
              <span className="m-tl-sec">{timeParts.sec}</span>
            </>
          )}
        </div>

        <div className="m-tl-axis">
          <span
            className={`m-tl-dot ${dotClass} ${hasRisk ? 'm-tl-dot-risk' : ''} ${
              isSelected ? 'm-tl-dot-active' : ''
            }`}
          />
        </div>

        <div className="m-tl-card-wrap">
          <div className="m-tl-card-outer">
            {batchMode && (
              <button
                type="button"
                className={`m-survey-check-dot ${isChecked ? 'm-survey-check-dot-active' : ''}`}
                aria-label={isChecked ? '取消选中' : '选中'}
                onClick={() => onToggleSelect(item.id)}
              >
                {isChecked ? <IconCheck size={12} /> : null}
              </button>
            )}

            <div
              role="button"
              tabIndex={0}
              data-survey-media={item.id}
              className={`m-tl-card ${item.kind === 'audio' ? 'm-tl-card-audio' : ''} ${
                item.excluded ? 'm-survey-media-excluded' : ''
              } ${isSelected ? 'm-tl-card-selected' : ''}`}
              onClick={handleActivate}
              onDoubleClick={() => {
                if (!batchMode) onOpenMedia(item.id);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleActivate();
                }
              }}
            >
              {item.kind === 'photo' && (
                <div className="m-tl-thumb">
                  {thumb ? <img draggable={false} src={thumb} alt="" /> : <IconPhoto size={18} />}
                  {(isOverview || item.extractedFromVideo) && (
                    <span className="m-tl-thumb-tag">{isOverview ? '全景' : '截帧'}</span>
                  )}
                </div>
              )}

              {item.kind === 'video' && (
                <div className="m-tl-thumb m-tl-thumb-video">
                  <span className="m-tl-video-play">
                    <IconPlay size={14} />
                  </span>
                  {item.durationSec ? (
                    <span className="m-tl-thumb-dur m-insp-mono">
                      {formatDurationCompact(item.durationSec)}
                    </span>
                  ) : null}
                </div>
              )}

              {item.kind === 'audio' && (
                <button
                  type="button"
                  className={`m-tl-play-btn ${isPlaying ? 'm-tl-play-btn-active' : ''}`}
                  aria-label={isPlaying ? '暂停语音' : '播放语音'}
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePlayAudio(entry.key, item.id);
                  }}
                >
                  {isPlaying ? <IconPause size={15} /> : <IconPlay size={15} />}
                </button>
              )}

              <div className="m-tl-body">
                <div className="m-tl-head">
                  <span className="m-tl-title">{buildMediaDisplayTitle(item)}</span>
                </div>

                <div className="m-tl-sub">
                  <span className={`m-survey-badge ${typeBadgeClass}`}>{typeLabel}</span>
                  <span className={`m-survey-badge m-tl-group-pill ${subject ? 'm-tl-group-assigned' : ''}`}>
                    {subject ? subject.name : '待归位'}
                  </span>
                  {item.kind === 'audio' && (
                    <span className={`m-tl-wave ${isPlaying ? 'm-tl-wave-playing' : ''}`} aria-hidden="true">
                      {WAVE_HEIGHTS.map((h, i) => (
                        <i key={i} style={{ height: `${h}%` }} />
                      ))}
                    </span>
                  )}
                  {hasRisk && <span className="m-survey-badge m-survey-badge-risk">风险</span>}
                  {item.dimensions.length > 0 && (
                    <span className="m-survey-badge m-survey-badge-ok">{item.dimensions.length} 尺寸</span>
                  )}
                  {item.recordingAnchor && (
                    <span className="m-tl-anchor-tag m-insp-mono">
                      <IconMic size={11} />
                      <span>{formatOffsetMMSS(item.recordingAnchor.offsetSec)}</span>
                    </span>
                  )}
                  {item.excluded && <span className="m-survey-badge m-survey-badge-warn">废片</span>}
                  <span className="m-tl-filename">{item.originalRelPath}</span>
                </div>
              </div>

              {isWideLayout && !batchMode && !sortMode && (
                <button
                  type="button"
                  className="m-tl-annot-btn"
                  title="打开全屏标注"
                  aria-label="打开全屏标注"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenMedia(item.id);
                  }}
                >
                  <IconSliders size={14} />
                </button>
              )}
            </div>

            {sortMode && (
              <div className="m-survey-sort-controls">
                <button
                  type="button"
                  className="m-survey-sort-btn"
                  disabled={mediaIdx === 0}
                  aria-label="上移"
                  onClick={() => onReorder(orderedIds, mediaIdx, mediaIdx - 1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="m-survey-sort-btn"
                  disabled={mediaIdx === totalMediaCount - 1}
                  aria-label="下移"
                  onClick={() => onReorder(orderedIds, mediaIdx, mediaIdx + 1)}
                >
                  ↓
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {brk && (
        <div className="m-tl-break-row">
          <div className="m-tl-date-spacer" />
          <div className="m-tl-axis m-tl-axis-gap" />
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
              className="m-tl-split-btn"
              onClick={() => onSplitFromIndex(orderedIds, mediaIdx + 1)}
            >
              在此切段建新组
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export default SurveyTimelineRow;
