import { useMemo, useRef, useState } from 'react';
import {
  buildMediaDisplayTitle,
  formatOffsetMMSS,
  formatTimeParts,
  type MediaAssetMeta,
  type SurveyManifestV1,
  type TimelineBreakSuggestion,
} from '../../utils/fieldSurvey';
import { matrixRows } from '../../utils/fieldSurvey/timelineMatrix';
import { IconEdit, IconMic, IconPause, IconPhoto, IconPlay, IconTrash, IconVideo } from './Icons';
import type { useTimelineDays } from './useTimelineDays';
import './surveyMatrix.css';

const REC_WAVE = [36, 70, 52, 94, 60, 80, 44];

interface Props {
  days: ReturnType<typeof useTimelineDays>;
  project: SurveyManifestV1;
  thumbs: Record<string, string>;
  breaks: TimelineBreakSuggestion[];
  minutes: number | 'auto';
  batch: boolean;
  sorting: boolean;
  selected: Set<string>;
  select: (ids: string[]) => void;
  move: (from: number, to: number) => void;
  split: (index: number) => void;
  open: (id: string) => void;
  playing: string | null;
  play: (key: string, id: string, offset?: number) => void;
  photos: MediaAssetMeta[];
  calibrate: (id: string, time: number) => void;
  onRenameRecording?: (id: string, title: string) => void;
  onDeleteRecording?: (id: string) => void;
}

export default function SurveyTimelineMatrix({
  days,
  project,
  thumbs,
  breaks,
  minutes,
  batch,
  sorting,
  selected,
  select,
  move,
  split,
  open,
  playing,
  play,
  photos,
  calibrate,
  onRenameRecording,
  onDeleteRecording,
}: Props) {
  const [source, setSource] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const drag = useRef<{
    start: number;
    x: number;
    y: number;
    moved: boolean;
    initial: Set<string>;
  } | null>(null);
  const byNext = new Map(breaks.map((b) => [b.nextMediaId, b]));
  const { entries } = days;
  const rows = matrixRows(entries, minutes, new Set(byNext.keys()));
  const visible = entries.flatMap((e) => (e.entryType === 'media' ? [e] : []));
  const subjects = new Map(project.subjects.map((s) => [s.id, s.name]));
  // 分段聚合真实锚点，避免为每条素材创建一个节点。
  const density = useMemo(() => {
    const bins = new Map<string, number[]>();
    const durations = new Map(project.recordings.map((r) => [r.id, r.durationSec]));
    for (const m of Object.values(project.media)) {
      if (m.excluded) continue;
      const anchor = m.recordingAnchor;
      if (!anchor || m.capturedTimeSource === 'file_mtime') continue;
      const duration = durations.get(anchor.recordingId);
      if (!duration || duration <= 0) continue;
      const counts = bins.get(anchor.recordingId) ?? Array<number>(72).fill(0);
      const i = Math.max(0, Math.min(71, Math.floor((anchor.offsetSec / duration) * counts.length)));
      counts[i]++;
      bins.set(anchor.recordingId, counts);
    }
    return bins;
  }, [project.media, project.recordings]);
  const recordings = new Map(project.recordings.map((r) => [r.id, r]));
  const toggle = (ids: string[]) => {
    const next = new Set(selected);
    const remove = ids.every((id) => next.has(id));
    for (const id of ids) {
      if (remove) next.delete(id);
      else next.add(id);
    }
    select([...next]);
  };
  const place = (i: number) => {
    if (source === null) setSource(i);
    else {
      if (source !== i) move(source, i);
      setSource(null);
    }
  };
  const [listen, setListen] = useState<string | null>(null);
  const [jump, setJump] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const playIcon = (key: string) => (playing === key ? <IconPause size={14} /> : <IconPlay size={14} />);
  return (
    <div className="smx" aria-label="时间轴编排">
      {sorting && (
        <div className="smx-help">
          {source === null ? '拖到目标位置，或先点要移动的素材' : '点目标位置完成移动，再点原图取消'}
        </div>
      )}
      {batch && <div className="smx-help">滑过缩略图连选，点左侧时间选整段</div>}
      {rows.map((row, index) => {
        const date = rows[index - 1]?.dayKey !== row.dayKey && days.header(row.dayKey);
        if (days.folded(row.dayKey)) return date && <section key={row.key}>{date}</section>;
        if (row.entryType === 'recording') {
          const rec = row.recording;
          const bins = density.get(rec.id);
          const maxCount = bins ? Math.max(...bins) : 1;
          const isDirect = rec.timeSource === 'app_capture';
          const isPlayingRec = playing === row.key;
          const startParts = formatTimeParts(row.timestampMs);
          const endParts = formatTimeParts(rec.endedAtMs);
          const isRenaming = renamingId === rec.id;
          const sortedMarks = rec.marks ? [...rec.marks].sort((a, b) => a.offsetSec - b.offsetSec) : [];
          const commitRename = () => {
            const trimmed = renameDraft.trim();
            if (trimmed && onRenameRecording && trimmed !== (rec.title || rec.originalRelPath)) {
              onRenameRecording(rec.id, trimmed);
            }
            setRenamingId(null);
          };
          return (
            <section key={row.key}>
              {date}
              <div className="smx-row smx-track smx-track-audio">
                <div className="smx-axis">
                  {startParts.hm}
                  <small>{endParts.hm !== startParts.hm ? `~${endParts.hm}` : startParts.sec}</small>
                </div>
                <div className={`smx-rec ${isPlayingRec ? 'smx-rec-playing' : ''}`} data-survey-recording={rec.id}>
                  <div className="smx-rec-main">
                    <button
                      type="button"
                      className={`smx-rec-play ${isPlayingRec ? 'smx-rec-play-active' : ''}`}
                      onClick={() => {
                        setJump(null);
                        play(row.key, rec.id);
                      }}
                      aria-label={isPlayingRec ? '暂停录音' : '播放录音'}
                    >
                      {playIcon(row.key)}
                    </button>
                    <div className="smx-rec-info">
                      {isRenaming ? (
                        <div className="smx-rec-rename-row">
                          <input
                            type="text"
                            ref={focusRenameInput}
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename();
                              else if (e.key === 'Escape') setRenamingId(null);
                            }}
                            onBlur={commitRename}
                            aria-label="录音标题"
                          />
                        </div>
                      ) : (
                        <div className="smx-rec-head">
                          <strong>{rec.title || rec.originalRelPath}</strong>
                          <span className="m-survey-badge m-survey-type-audio">
                            {isDirect ? '直录' : '长录音'}
                          </span>
                          {rec.interruptedReason === 'background_auto_saved' && (
                            <span className="m-survey-badge">自动封口</span>
                          )}
                        </div>
                      )}
                      <div className="smx-rec-meta">
                        <span className={`m-tl-wave ${isPlayingRec ? 'm-tl-wave-playing' : ''}`} aria-hidden="true">
                          {REC_WAVE.map((h, i) => (
                            <i key={i} style={{ height: `${h}%` }} />
                          ))}
                        </span>
                        <small className="smx-rec-sub">
                          {rec.durationSec >= 3600
                            ? Math.floor(rec.durationSec / 3600) + ':' + formatOffsetMMSS(rec.durationSec % 3600)
                            : formatOffsetMMSS(rec.durationSec)}
                          {!isDirect && (rec.needsCalibration ? ' · 待校准' : ' · 关联 ' + row.linkedPhotoCount + ' 项')}
                          {isDirect && row.linkedPhotoCount > 0 && ' · 关联 ' + row.linkedPhotoCount + ' 项'}
                        </small>
                      </div>
                    </div>
                    {bins && (
                      <svg
                        className="smx-density"
                        role="img"
                        aria-label="拍摄素材在录音中的时间分布"
                        viewBox="0 0 288 32"
                        preserveAspectRatio="none"
                      >
                        <title>素材在录音中的分布，竖线越高表示该时段拍摄越多</title>
                        {bins.map((count, i) => {
                          const h = count ? 6 + (count / maxCount) * 20 : 2;
                          return (
                            <rect
                              key={i}
                              x={4 * i + 1}
                              y={16 - h / 2}
                              width={2}
                              height={h}
                              rx={1}
                              fill="currentColor"
                              opacity={count ? 0.8 : 0.25}
                            />
                          );
                        })}
                      </svg>
                    )}
                    <div className="smx-rec-actions">
                      {row.linkedPhotoCount > 0 && !sorting && !batch && (
                        <button
                          type="button"
                          className="smx-listen"
                          aria-pressed={listen === rec.id}
                          onClick={() => setListen(listen === rec.id ? null : rec.id)}
                        >
                          {listen === rec.id ? '收起' : '对照听'}
                        </button>
                      )}
                      {!isDirect && (
                        <details>
                          <summary aria-label="校准录音">校准</summary>
                          <select
                            aria-label="将录音起点对齐到照片"
                            value=""
                            onChange={(e) => {
                              const photo = project.media[e.target.value];
                              if (photo) calibrate(rec.id, photo.capturedAtMs);
                            }}
                          >
                            <option value="">
                              {photos.length ? '选择录音开始时的照片' : '暂无带时间的照片'}
                            </option>
                            {photos.map((p) => (
                              <option key={p.id} value={p.id}>
                                {formatTimeParts(p.capturedAtMs).full} · {buildMediaDisplayTitle(p)}
                              </option>
                            ))}
                          </select>
                        </details>
                      )}
                      {onRenameRecording && !sorting && !batch && (
                        <button
                          type="button"
                          className="smx-rec-icon-btn"
                          aria-label="重命名录音"
                          onClick={() => {
                            setRenameDraft(rec.title || rec.originalRelPath);
                            setRenamingId(rec.id);
                          }}
                        >
                          <IconEdit size={13} />
                        </button>
                      )}
                      {onDeleteRecording && !sorting && !batch && (
                        <button
                          type="button"
                          className="smx-rec-icon-btn smx-rec-icon-danger"
                          aria-label="删除录音"
                          onClick={() => onDeleteRecording(rec.id)}
                        >
                          <IconTrash size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                  {sortedMarks.length > 0 && (
                    <div className="smx-rec-marks">
                      {sortedMarks.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          className={`smx-rec-mark-chip ${
                            m.tag === 'risk'
                              ? 'smx-rec-mark-risk'
                              : m.tag === 'highlight'
                                ? 'smx-rec-mark-ok'
                                : ''
                          }`}
                          onClick={() => play(row.key, rec.id, m.offsetSec)}
                        >
                          <IconPlay size={9} />
                          <span className="m-insp-mono">{formatOffsetMMSS(m.offsetSec)}</span>
                          <span>{m.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        }
        const first = row.items[0];
        const gap = byNext.get(first.id);
        const subjectId = first.media.subjectId;
        const group =
          subjectId && row.items.every((item) => item.media.subjectId === subjectId)
            ? subjects.get(subjectId)
            : undefined;
        const single = row.items.length === 1 && !!group;
        const prev = rows[index - 1];
        const showGroup =
          group &&
          !single &&
          (date || prev?.entryType !== 'block' || prev.items.at(-1)?.media.subjectId !== subjectId);

        const times = row.items.map((e) => e.timestampMs);
        const start = row.dayKey ? formatTimeParts(Math.min(...times)).hm : '未知';
        const end = row.dayKey ? formatTimeParts(Math.max(...times)).hm : start;
        const rec = row.recordingId && recordings.get(row.recordingId);
        return (
          <section key={row.key}>
            {date}
            {gap && !batch && !sorting && (
              <button className="smx-gap" onClick={() => split(first.mediaIndex)}>
                {gap.reason === 'geo_jump'
                  ? '位移 ' + gap.distanceMeters + ' 米'
                  : '间隔 ' + Math.round(gap.timeGapSec / 60) + ' 分钟'}{' '}
                · 从这里分组
              </button>
            )}
            <div className={'smx-row' + (rec ? ' smx-track' : '')}>
              <div className="smx-axis">
                <button disabled={!batch} onClick={() => toggle(row.items.map((e) => e.id))}>
                  {start}
                  {end !== start && <small>{end}</small>}
                  {batch && <small>选 {row.items.length} 项</small>}
                </button>
                {rec && !batch && !sorting && (
                  <button
                    className="smx-audio"
                    aria-label="显示录音时间点"
                    aria-pressed={listen === rec.id}
                    onClick={() => setListen(listen === rec.id ? null : rec.id)}
                  >
                    <IconMic size={15} />
                  </button>
                )}
              </div>
              <div className={single ? 'smx-grid smx-single' : 'smx-grid'}>
                {showGroup && <div className="smx-group" data-drop-group={subjectId}>{group}</div>}
                {row.items.map(({ media: m, mediaIndex: i, key }) => {
                  const title = buildMediaDisplayTitle(m);
                  const anchor = m.recordingAnchor;
                  const marked = (batch && selected.has(m.id)) || (sorting && source === i);
                  const TagIcon =
                    m.kind === 'video' ? IconVideo : m.kind === 'audio' ? IconMic : IconPhoto;
                  const label = m.excluded
                    ? '废片'
                    : m.tags.includes('risk')
                      ? '风险'
                      : m.role === 'overview'
                        ? '全景'
                        : m.subjectId
                          ? group
                            ? null
                            : subjects.get(m.subjectId)
                          : project.subjects.length
                            ? '待归位'
                            : null;
                  return (
                    <div
                      key={key}
                      className={
                        'smx-cell' + (marked ? ' marked' : '') + (sorting && over === i ? ' target' : '')
                      }
                    >
                      <button
                        data-pos={i} data-survey-media={m.id}
                        className="smx-tile"
                        aria-label={title}
                        aria-pressed={batch || sorting ? marked : undefined}
                        style={{ touchAction: batch || sorting ? 'none' : 'pan-y' }}
                        onPointerDown={(e) => {
                          if ((!batch && !sorting) || !e.isPrimary) return;
                          e.currentTarget.setPointerCapture(e.pointerId);
                          drag.current = {
                            start: i,
                            x: e.clientX,
                            y: e.clientY,
                            moved: false,
                            initial: new Set(selected),
                          };
                        }}
                        onPointerMove={(e) => {
                          const d = drag.current;
                          if (!d || !e.isPrimary || Math.hypot(e.clientX - d.x, e.clientY - d.y) < 7)
                            return;
                          const target = document
                            .elementFromPoint(e.clientX, e.clientY)
                            ?.closest<HTMLElement>('[data-pos]');
                          if (!target) return;
                          const to = Number(target.dataset.pos);
                          d.moved = true;
                          if (sorting) {
                            setSource(d.start);
                            setOver(to);
                            return;
                          }
                          const next = new Set(d.initial);
                          const remove = d.initial.has(m.id);
                          for (const item of visible) {
                            if (
                              item.mediaIndex < Math.min(d.start, to) ||
                              item.mediaIndex > Math.max(d.start, to)
                            )
                              continue;
                            if (remove) next.delete(item.id);
                            else next.add(item.id);
                          }
                          select([...next]);
                        }}
                        onPointerCancel={() => {
                          drag.current = null;
                          setOver(null);
                          setSource(null);
                        }}
                        onPointerUp={(e) => {
                          const d = drag.current;
                          if (!d?.moved || !sorting) return;
                          const hit = document
                            .elementFromPoint(e.clientX, e.clientY)
                            ?.closest<HTMLElement>('[data-pos]');
                          if (hit && Number(hit.dataset.pos) !== d.start)
                            move(d.start, Number(hit.dataset.pos));
                          setOver(null);
                          setSource(null);
                        }}
                        onClick={(e) => {
                          if (drag.current?.moved && e.detail !== 0) {
                            drag.current = null;
                            return;
                          }
                          if (batch) toggle([m.id]);
                          else if (sorting) place(i);
                          else open(m.id);
                        }}
                      >
                        {thumbs[m.id] ? (
                          <img draggable={false} loading="lazy" src={thumbs[m.id]} alt="" />
                        ) : (
                          <TagIcon size={26} />
                        )}
                        {m.kind === 'video' && thumbs[m.id] && (
                          <span className="smx-video">
                            <IconPlay size={12} />
                          </span>
                        )}
                        {(marked || label) && (
                          <span className={m.tags.includes('risk') ? 'smx-badge smx-risk' : 'smx-badge'}>
                            {marked ? '✓' : label}
                          </span>
                        )}
                        {!single && (m.caption || m.dimensions.length > 0 || m.kind !== 'photo') && (
                          <span className="smx-title">
                            {m.caption ||
                              (m.kind === 'video' && m.durationSec
                                ? formatOffsetMMSS(m.durationSec)
                                : title)}
                          </span>
                        )}
                      </button>
                      {!sorting && !batch && rec && listen === rec.id && anchor && (
                        <button
                          className="smx-jump"
                          onClick={() => {
                            const pause = jump === key && playing === 'rec:' + rec.id;
                            setJump(pause ? null : key);
                            play('rec:' + rec.id, rec.id, pause ? undefined : anchor.offsetSec);
                          }}
                        >
                          {jump === key ? playIcon('rec:' + rec.id) : <IconPlay />}{' '}
                          {formatOffsetMMSS(anchor.offsetSec)}
                        </button>
                      )}
                      {!sorting && !batch && m.kind === 'audio' && (
                        <button className="smx-jump" onClick={() => play(key, m.id)}>
                          {playIcon(key)} 语音
                        </button>
                      )}
                    </div>
                  );
                })}
                {single && (
                  <div className="smx-single-info" data-drop-group={subjectId}>
                    <strong>{group}</strong>
                    <small>{first.media.caption || buildMediaDisplayTitle(first.media)}</small>
                  </div>
                )}
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}

function focusRenameInput(input: HTMLInputElement | null) {
  input?.focus({ preventScroll: true });
}
