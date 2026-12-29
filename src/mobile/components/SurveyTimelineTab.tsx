import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildUnifiedTimeline,
  type MediaAssetMeta,
  type RecordingMark,
  type SurveyManifestV1,
  type SurveyPin,
  type TimelineBreakSuggestion,
  type TimelineMediaFilter,
  type TimelineScopeFilter,
  type UnifiedTimelineEntry,
} from '../../utils/fieldSurvey';
import { readMediaBlob } from '../survey/mediaVault';
import { triggerHaptic } from '../survey/haptics';
import { useTimelineDays } from './useTimelineDays';
import SurveyTimelineMatrix from './SurveyTimelineMatrix';
import SurveyTimelineRow from './SurveyTimelineRow';
import { IconChevronDown, IconLock, IconPause, IconSliders, IconSort } from './Icons';

import SurveyQuickArrange from './SurveyQuickArrange';

export interface SurveyTimelineTabProps {
  matrix: boolean;
  onMatrix: (matrix: boolean) => void;
  project: SurveyManifestV1;
  orderedMedia: MediaAssetMeta[];
  thumbs: Record<string, string>;
  breaks: TimelineBreakSuggestion[];
  timestampedPhotos: MediaAssetMeta[];
  selectedKey: string | null;
  previewOpen?: boolean;
  recordingActive: boolean;
  isWideLayout: boolean;
  onSelectEntry: (entry: UnifiedTimelineEntry) => void;
  onOpenMedia: (mediaId: string) => void;
  onSplitFromIndex: (orderedIds: string[], startIdx: number) => void;
  onReorder: (orderedIds: string[], fromIdx: number, toIdx: number) => void;
  onNewGroup: (ids: string[]) => void;
  onBatchAssign: (mediaIds: string[], subjectId: string | undefined, pinId?: string) => void;
  onBatchExclude: (mediaIds: string[], excluded: boolean) => void;
  onCalibrateRecording: (recId: string, photoCapturedAtMs: number) => void;
  onUpdateRecording?: (recId: string, patch: { title?: string; marks?: RecordingMark[] }) => void;
  onDeleteRecording?: (recId: string) => void;
  onNotify?: (msg: string) => void;
}

const SurveyTimelineTab: React.FC<SurveyTimelineTabProps> = ({
  matrix,
  onMatrix,
  project,
  orderedMedia,
  thumbs,
  breaks,
  timestampedPhotos,
  selectedKey,
  previewOpen,
  recordingActive,
  isWideLayout,
  onSelectEntry,
  onOpenMedia,
  onSplitFromIndex,
  onReorder,
  onNewGroup,
  onBatchAssign,
  onBatchExclude,
  onCalibrateRecording,
  onUpdateRecording,
  onDeleteRecording,
  onNotify,
}) => {
  const pane = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<'filter' | 'display' | null>(null);
  const controls = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!panel) return;
    const outside = (e: PointerEvent) => {
      if (!controls.current?.contains(e.target as Node)) setPanel(null);
    };
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPanel(null);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', close);
    };
  }, [panel]);
  const [minutes, setMinutes] = useState<number | 'auto'>('auto');
  const [category, setCategory] = useState<TimelineMediaFilter>('all');
  const [scope, setScope] = useState<TimelineScopeFilter>('all');
  const [batchMode, setBatchMode] = useState(false);
  const [sortMode, setSortMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [targetSubjectId, setTargetSubjectId] = useState<string>('new');
  const [targetPinId, setTargetPinId] = useState<string>('');
  const [expandedCalibRecId, setExpandedCalibRecId] = useState<string | null>(null);

  // 时间轴内联播放（预缓存 ObjectURL 保持 iOS Safari 同步手势激活 + 单实例 audio 互斥播放）
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlsRef = useRef<Map<string, string>>(new Map());
  const pendingSeekRef = useRef<{ listener: () => void } | null>(null);
  const request = useRef(0);

  const [playingKey, setPlayingKey] = useState<string | null>(null);

  useEffect(() => {
    if (!recordingActive && !previewOpen) return;
    request.current++;
    audioRef.current?.pause();
  }, [recordingActive, previewOpen]);

  const audioTargets = useMemo(() => {
    const list: Array<{ key: string; hintPath: string }> = [];
    for (const r of project.recordings) {
      list.push({ key: r.id, hintPath: r.originalRelPath });
    }
    for (const m of orderedMedia) {
      if (m.kind === 'audio') {
        list.push({ key: m.id, hintPath: m.originalRelPath });
      }
    }
    return list;
  }, [project.recordings, orderedMedia]);

  // 预读取当前项目所有音频 ObjectURL，避免点击播放时跨越 await 丢失 iOS 用户手势
  useEffect(() => {
    let alive = true;
    const validKeys = new Set(audioTargets.map((t) => t.key));
    const urlMap = audioUrlsRef.current;

    for (const [k, url] of urlMap.entries()) {
      if (!validKeys.has(k)) {
        URL.revokeObjectURL(url);
        urlMap.delete(k);
      }
    }

    for (const target of audioTargets) {
      if (urlMap.has(target.key)) continue;
      void readMediaBlob(project.id, target.key, {
        hintPath: target.hintPath,
        kindHint: 'audio',
      }).then((blob) => {
        if (!alive || !blob || urlMap.has(target.key)) return;
        urlMap.set(target.key, URL.createObjectURL(blob));
      });
    }

    return () => {
      alive = false;
    };
  }, [project.id, audioTargets]);

  useEffect(() => {
    const urlMap = audioUrlsRef.current;
    return () => {
      request.current += 1;
      if (audioRef.current) {
        if (pendingSeekRef.current) {
          audioRef.current.removeEventListener('loadedmetadata', pendingSeekRef.current.listener);
          pendingSeekRef.current = null;
        }
        audioRef.current.pause();
        audioRef.current = null;
      }
      for (const url of urlMap.values()) {
        URL.revokeObjectURL(url);
      }
      urlMap.clear();
    };
  }, [project.id]);

  const orderedIds = useMemo(() => orderedMedia.map((m) => m.id), [orderedMedia]);
  const suggestions = useMemo(
    () => breaks.filter((b) => !project.media[b.nextMediaId]?.subjectId),
    [breaks, project.media],
  );
  const breakAfterId = useMemo(() => new Map(suggestions.map((b) => [b.prevMediaId, b])), [suggestions]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const subjectById = useMemo(() => new Map(project.subjects.map((s) => [s.id, s])), [project.subjects]);
  const anchorViewMediaIds = useMemo(() => {
    const set = new Set<string>();
    for (const s of project.subjects) {
      for (const v of s.anchorViews) set.add(v.mediaId);
    }
    return set;
  }, [project.subjects]);

  const { entries: filtered, counts } = useMemo(
    () => buildUnifiedTimeline(orderedMedia, project.recordings, category, scope),
    [orderedMedia, project.recordings, category, scope],
  );

  const days = useTimelineDays(filtered, batchMode || sortMode);
  const { entries } = days;
  const visibleIds = entries.flatMap((e) => (e.entryType === 'media' ? [e.id] : []));
  const targetSubject = subjectById.get(targetSubjectId);
  const availablePins: Array<{ pin: SurveyPin; viewTitle: string }> = [];
  if (targetSubject) {
    for (const v of targetSubject.anchorViews) {
      for (const p of v.pins) {
        availablePins.push({ pin: p, viewTitle: v.title });
      }
    }
  }

  const togglePlayAudio = async (entryKey: string, blobKey: string, offset?: number) => {
    if (recordingActive) {
      onNotify?.('请先结束现场录音再播放');
      return;
    }
    const token = ++request.current;
    // 在同步点击手势内立刻创建/复用持久 audio 元素，防止 iOS Safari 拒绝跨 await 的播放
    let el = audioRef.current;
    if (!el) {
      el = new Audio();
      el.setAttribute('playsinline', '');
      const player = el;
      player.onpause = () => {
        if (audioRef.current === player && player.paused) setPlayingKey(null);
      };
      audioRef.current = el;
    }

    if (playingKey === entryKey && offset === undefined) {
      el.pause();
      setPlayingKey(null);
      return;
    }

    const seekSafely = (targetEl: HTMLAudioElement, targetSec: number) => {
      if (pendingSeekRef.current) {
        targetEl.removeEventListener('loadedmetadata', pendingSeekRef.current.listener);
        pendingSeekRef.current = null;
      }
      if (targetEl.readyState >= 1) {
        targetEl.currentTime = Math.max(0, targetSec);
        return;
      }
      const onLoaded = () => {
        targetEl.removeEventListener('loadedmetadata', onLoaded);
        pendingSeekRef.current = null;
        if (request.current === token) {
          targetEl.currentTime = Math.max(0, targetSec);
        }
      };
      pendingSeekRef.current = { listener: onLoaded };
      targetEl.addEventListener('loadedmetadata', onLoaded);
    };

    try {
      let url = audioUrlsRef.current.get(blobKey);
      if (!url) {
        // 先在同步手势内触发一次 load() 解锁音频管线
        el.load();
        const hintPath = audioTargets.find((t) => t.key === blobKey)?.hintPath;
        const blob = await readMediaBlob(project.id, blobKey, { hintPath, kindHint: 'audio' });
        if (request.current !== token) return;
        if (!blob) {
          onNotify?.('本机没有这段录音');
          return;
        }
        url = URL.createObjectURL(blob);
        audioUrlsRef.current.set(blobKey, url);
      }

      if (el.dataset.key !== entryKey || el.src !== url) {
        el.pause();
        if (pendingSeekRef.current) {
          el.removeEventListener('loadedmetadata', pendingSeekRef.current.listener);
          pendingSeekRef.current = null;
        }
        el.dataset.key = entryKey;
        el.src = url;
        el.onended = () => {
          if (audioRef.current === el) setPlayingKey(null);
        };
        el.onerror = () => {
          if (audioRef.current === el) setPlayingKey(null);
        };
      }

      if (offset !== undefined) {
        seekSafely(el, offset);
      }
      setPlayingKey(entryKey);
      await el.play();
    } catch (err) {
      if (request.current === token) {
        setPlayingKey(null);
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError') {
          onNotify?.('浏览器拦截了自动播放，请再点一次');
        } else if (name === 'NotSupportedError') {
          onNotify?.('音频格式不支持（若为旧版录制请重新直录测试）');
        } else {
          onNotify?.('无法播放，请检查录音文件后重试');
        }
      }
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    triggerHaptic('light');
  };

  const exitBatchMode = () => {
    setBatchMode(false);
    setSelectedIds([]);
  };

  const handleToggleSortMode = () => {
    if (batchMode) exitBatchMode();
    if (!sortMode && (category !== 'all' || scope !== 'all')) {
      setCategory('all');
      setScope('all');
    }
    setSortMode((v) => !v);
  };

  const handleApplyBatchAssign = () => {
    if (selectedIds.length === 0) return;
    if (selectedIds.some((id) => anchorViewMediaIds.has(id))) {
      onNotify?.('请先取消选中全景基准图，以保留图钉关联');
      return;
    }
    if (targetSubjectId === 'new') onNewGroup(selectedIds);
    else onBatchAssign(selectedIds, targetSubjectId || undefined, targetPinId || undefined);
    triggerHaptic('medium');
    exitBatchMode();
  };

  if (orderedMedia.length === 0 && project.recordings.length === 0) {
    return (
      <section className="m-card m-tl-empty">
        <div className="m-insp-title">还没有素材</div>
        <div className="m-subtitle">现场可直接录音、拍照或拍视频，补录可选相册或音频。</div>
      </section>
    );
  }

  const canShowBreaks = !batchMode && !sortMode && category === 'all' && scope === 'all';

  const types = { all: '全部素材', photo: '照片', video: '视频', audio: '录音' };
  const scopes = { all: '全部', inbox: '待归位', risk: '风险', trash: '废片' };
  const trash = orderedMedia.filter((m) => m.excluded);
  const changeExcluded = (ids: string[], excluded: boolean) => {
    onBatchExclude(ids, excluded);
    if (ids.length === visibleIds.length && (scope !== 'all' || category !== 'all')) {
      setScope('all');
      setCategory('all');
    }
  };
  const filterTitle =
    scope === 'all' ? types[category] : scopes[scope] + (category === 'all' ? '' : types[category]);
  return (
    <div
      ref={pane}
      className="m-tl-pane"
      data-arranging={batchMode || sortMode || undefined}
      style={{ paddingBottom: batchMode && selectedIds.length ? 146 : 0 }}
    >
      {!batchMode && !sortMode && (
        <SurveyQuickArrange
          key={project.id + scope + category}
          pane={pane}
          project={project}
          orderedIds={orderedIds}
          anchors={anchorViewMediaIds}
          thumbs={thumbs}
          onNewGroup={onNewGroup}
          onBatchAssign={onBatchAssign}
          onBatchExclude={changeExcluded}
          onReorder={onReorder}
          select={(ids) => {
            setPanel(null);
            if (ids.some((id) => !visibleIds.includes(id))) {
              setScope('all');
              setCategory('all');
            }
            setSelectedIds(ids);
            setBatchMode(true);
          }}
        />
      )}
      <div className="smx-controls" ref={controls}>
        <div className="smx-toolbar">
          {batchMode ? (
            <>
              <button
                onClick={() => setSelectedIds(selectedIds.length === visibleIds.length ? [] : visibleIds)}
              >
                {selectedIds.length === visibleIds.length ? '全不选' : '全选'}
              </button>
              <strong>已选 {selectedIds.length} 项</strong>
              <button onClick={exitBatchMode}>取消</button>
            </>
          ) : sortMode ? (
            <>
              <strong>调整顺序</strong>
              <button onClick={handleToggleSortMode}>完成</button>
            </>
          ) : (
            <>
              <button
                className="smx-filter"
                aria-expanded={panel === 'filter'}
                onClick={() => setPanel(panel === 'filter' ? null : 'filter')}
              >
                {filterTitle}
                <span>{entries.length}</span>
                <IconChevronDown size={15} />
              </button>
              <div className="smx-tools">
                {playingKey && (
                  <button
                    aria-label="暂停播放"
                    onClick={() => {
                      audioRef.current?.pause();
                      setPlayingKey(null);
                    }}
                  >
                    <IconPause size={17} />
                  </button>
                )}
                <button
                  onClick={() => {
                    setPanel(null);
                    setBatchMode(true);
                  }}
                >
                  选择
                </button>
                <button
                  onClick={() => {
                    setPanel(null);
                    handleToggleSortMode();
                  }}
                >
                  <IconSort size={17} />
                  排序
                </button>
                <button
                  aria-label="显示设置"
                  aria-expanded={panel === 'display'}
                  onClick={() => setPanel(panel === 'display' ? null : 'display')}
                >
                  <IconSliders size={20} />
                </button>
              </div>
            </>
          )}
        </div>
        {days.overview}
        {panel === 'filter' && (
          <div className="smx-options">
            <div role="group" aria-label="素材类型">
              {(Object.keys(types) as TimelineMediaFilter[]).map((key) => (
                <button key={key} aria-pressed={category === key} onClick={() => setCategory(key)}>
                  {key === 'all' ? '全部' : types[key]}{' '}
                  <span>
                    {scope === 'trash'
                      ? trash.filter((m) => key === 'all' || m.kind === key).length
                      : counts[key]}
                  </span>
                </button>
              ))}
            </div>
            <div role="group" aria-label="素材状态">
              {(Object.keys(scopes) as TimelineScopeFilter[]).map((key) => (
                <button
                  key={key}
                  aria-pressed={scope === key}
                  onClick={() => {
                    setScope(key);
                    setCategory('all');
                    setPanel(null);
                  }}
                >
                  {key === 'all' ? '所有状态' : scopes[key]}{' '}
                  {key === 'trash' ? trash.length : key !== 'all' && counts[key]}
                </button>
              ))}
            </div>
          </div>
        )}
        {panel === 'display' && (
          <div className="smx-options">
            <div role="group" aria-label="视图">
              <span>视图</span>
              <button aria-pressed={matrix} onClick={() => onMatrix(true)}>
                编排
              </button>
              <button aria-pressed={!matrix} onClick={() => onMatrix(false)}>
                列表
              </button>
            </div>
            {matrix && (
              <div role="group" aria-label="时间分段">
                <span>分段</span>
                {(['auto', 1, 5, 15, 60] as const).map((n) => (
                  <button key={n} aria-pressed={n === minutes} onClick={() => setMinutes(n)}>
                    {n === 'auto' ? '自动' : n === 60 ? '1 小时' : n + ' 分钟'}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {category === 'audio' && (
        <div className="m-tl-audio-hint">
          <IconLock size={14} />
          <span>如需锁屏长录，请用系统语音备忘录录好，再点「音频」导入。</span>
        </div>
      )}
      {/* 左侧时间轴 + 右侧分类排序卡片流 */}
      {entries.length === 0 ? (
        <section className="m-card m-tl-empty">
          <div className="m-subtitle">没有符合条件的素材。</div>
          <button
            className="m-btn m-btn-ghost"
            onClick={() => {
              setScope('all');
              setCategory('all');
              setPanel(null);
            }}
          >
            清除筛选
          </button>
        </section>
      ) : matrix ? (
        <SurveyTimelineMatrix
          key={sortMode ? 'sort' : batchMode ? 'batch' : 'browse'}
          days={days}
          project={project}
          thumbs={thumbs}
          minutes={minutes}
          breaks={category === 'all' && scope === 'all' ? suggestions : []}
          batch={batchMode}
          sorting={sortMode}
          selected={selectedSet}
          select={setSelectedIds}
          move={(from, to) => onReorder(orderedIds, from, to)}
          split={(i) => {
            const remaining = orderedMedia
              .slice(i)
              .filter((m) => !m.subjectId && !m.excluded)
              .map((m) => m.id);
            if (!remaining.length) {
              onNotify?.('此处之后没有待归位素材');
              return;
            }
            if (project.subjects.length) onNewGroup(remaining);
            else
              onSplitFromIndex(
                orderedIds.filter((id) => !project.media[id].excluded),
                orderedMedia.slice(0, i).filter((m) => !m.excluded).length,
              );
          }}
          open={onOpenMedia}
          playing={playingKey}
          play={togglePlayAudio}
          photos={timestampedPhotos}
          calibrate={onCalibrateRecording}
          onRenameRecording={onUpdateRecording ? (id, title) => onUpdateRecording(id, { title }) : undefined}
          onDeleteRecording={onDeleteRecording}
        />
      ) : (
        <div className="m-tl" role="list" aria-label="现场调研时间轴">
          {entries.map((entry, idx) => {
            const header = entries[idx - 1]?.dayKey !== entry.dayKey && days.header(entry.dayKey);
            if (days.folded(entry.dayKey)) return header && <React.Fragment key={entry.key}>{header}</React.Fragment>;
            const mediaId = entry.entryType === 'media' ? entry.media.id : undefined;
            const sub =
              entry.entryType === 'media' && entry.media.subjectId
                ? subjectById.get(entry.media.subjectId)
                : undefined;
            return (
              <SurveyTimelineRow
                key={entry.key}
                entry={entry}
                header={header}
                subject={sub}
                isOverview={
                  entry.entryType === 'media' &&
                  (entry.media.role === 'overview' || anchorViewMediaIds.has(entry.media.id))
                }
                isSelected={isWideLayout && selectedKey === entry.key}
                isWideLayout={isWideLayout}
                batchMode={batchMode}
                sortMode={sortMode}
                totalMediaCount={orderedMedia.length}
                isChecked={mediaId ? selectedSet.has(mediaId) : false}
                isPlaying={playingKey === entry.key}
                thumb={mediaId ? thumbs[mediaId] : undefined}
                brk={canShowBreaks && mediaId ? breakAfterId.get(mediaId) : undefined}
                expandedCalibRecId={expandedCalibRecId}
                timestampedPhotos={timestampedPhotos}
                orderedIds={orderedIds}
                onSelectEntry={onSelectEntry}
                onToggleCalibRec={(recId) =>
                  setExpandedCalibRecId((prev) => (prev === recId ? null : recId))
                }
                onTogglePlayAudio={(ek, bk) => void togglePlayAudio(ek, bk)}
                onToggleSelect={toggleSelect}
                onOpenMedia={onOpenMedia}
                onReorder={onReorder}
                onSplitFromIndex={onSplitFromIndex}
                onCalibrateRecording={(recId, ms) => {
                  onCalibrateRecording(recId, ms);
                  setExpandedCalibRecId(null);
                }}
              />
            );
          })}
        </div>
      )}

      {/* 批量编排浮动底栏 */}
      {batchMode && selectedIds.length > 0 && (
        <div className="m-survey-batch-bar" role="region" aria-label="批量操作">
          {scope === 'trash' ? (
            <button
              className="m-btn m-btn-primary"
              onClick={() => {
                changeExcluded(selectedIds, false);
                exitBatchMode();
              }}
            >
              恢复所选 ({selectedIds.length})
            </button>
          ) : (
            <>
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
                  <option value="new">新建分组</option>
                  <option value="">移至待归位</option>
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
                    {availablePins.map(({ pin, viewTitle }) => (
                      <option key={pin.id} value={pin.id}>
                        {viewTitle} · #{pin.number}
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
                    changeExcluded(selectedIds, true);
                    exitBatchMode();
                  }}
                >
                  移到废片 ({selectedIds.length})
                </button>
                <button type="button" className="m-btn m-btn-primary" onClick={handleApplyBatchAssign}>
                  应用归组 ({selectedIds.length})
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default React.memo(SurveyTimelineTab);
