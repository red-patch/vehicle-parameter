import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import { triggerHaptic } from '../survey/haptics';
import { IconClose, IconPlus } from './Icons';
import type { SurveyTimelineTabProps } from './SurveyTimelineTab';
import './surveyQuickArrange.css';

type Props = Pick<
  SurveyTimelineTabProps,
  'project' | 'onNewGroup' | 'onBatchAssign' | 'onBatchExclude' | 'onReorder' | 'thumbs'
> & {
  pane: RefObject<HTMLDivElement | null>;
  orderedIds: string[];
  anchors: Set<string>;
  select: (ids: string[]) => void;
};
const sourceSelector = '[data-survey-media],[data-survey-recording]';
const tray = '.survey-arrange';
const movable = (node: HTMLElement) => node.dataset.surveyMedia;
export default function SurveyQuickArrange({
  pane,
  project,
  orderedIds,
  anchors,
  thumbs,
  onNewGroup,
  onBatchAssign,
  onBatchExclude,
  onReorder,
  select,
}: Props) {
  const preview = useRef<HTMLSpanElement>(null);
  const [source, setSource] = useState<HTMLElement | null>(null);
  const id = source && movable(source);
  const item = id ? project.media[id] : undefined;
  const linked =
    source && !id
      ? orderedIds.filter((key) => {
          const m = project.media[key];
          return !m.excluded && m.recordingAnchor?.recordingId === source.dataset.surveyRecording;
        })
      : [];
  const canGroup = item && !item.excluded && !anchors.has(item.id) && !item.pinId;
  function assign(group: string) {
    if (!item || !canGroup || group === (item.subjectId ?? '')) return;
    if (group === 'new') onNewGroup([item.id]);
    else onBatchAssign([item.id], group || undefined);
  }
  const drop = useEffectEvent((target: HTMLElement) => {
    if (!item || item.excluded) return;
    const group = target.dataset.dropGroup;
    if (group !== undefined) assign(group);
    else {
      const from = orderedIds.indexOf(item.id),
        to = orderedIds.indexOf(movable(target) ?? '');
      if (from >= 0 && to >= 0 && from !== to) onReorder(orderedIds, from, to);
    }
  });
  useEffect(() => {
    const root = pane.current;
    const scroller = root?.closest('.m-content') ?? window;
    if (!root) return;
    const abort = new AbortController();
    const opts = { signal: abort.signal };
    let timer = 0,
      startX = 0,
      startY = 0,
      held = false,
      dragging = false,
      blockClick = false;
    let origin: HTMLElement | null = null,
      target: HTMLElement | null = null;
    function highlight(next: HTMLElement | null) {
      target?.classList.remove('survey-drop');
      target = next;
      target?.classList.add('survey-drop');
    }
    function reset() {
      clearTimeout(timer);
      if (preview.current) preview.current.hidden = true;
      highlight(null);
      origin = null;
      held = dragging = false;
    }
    function cancel() {
      reset();
      setSource(null);
    }
    function begin(e: PointerEvent) {
      blockClick = false;
      const el = e.target as Element;
      if (el.closest(tray)) return;
      cancel();
      if (!e.isPrimary || e.button !== 0 || !root?.contains(el)) return;
      origin = el.closest<HTMLElement>(sourceSelector);
      if (!origin || (el.closest('button') && el.closest('button') !== origin)) return;
      startX = e.clientX;
      startY = e.clientY;
      timer = window.setTimeout(() => {
        if (!origin?.isConnected) return;
        held = blockClick = true;
        setSource(origin);
        triggerHaptic('medium');
      }, 400);
    }
    function move(e: PointerEvent) {
      if (!origin || !e.isPrimary) return;
      if (!dragging && Math.hypot(e.clientX - startX, e.clientY - startY) < 9) return;
      if (!held) {
        reset();
        return;
      }
      if (!movable(origin)) return;
      dragging = true;
      if (preview.current) {
        preview.current.hidden = false;
        preview.current.style.transform = `translate3d(${e.clientX - 29}px,${e.clientY - 76}px,0) rotate(-5deg)`;
      }
      const next =
        document
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest<HTMLElement>('[data-drop-group],[data-survey-media]') ?? null;
      highlight(next !== origin && root?.contains(next) ? next : null);
      if (!next?.closest(tray)) {
        if (e.clientY < 100) scroller.scrollBy(0, -14);
        else if (e.clientY > window.innerHeight - 154) scroller.scrollBy(0, 14);
      }
    }
    function end(e: PointerEvent) {
      if (!e.isPrimary) return;
      if (dragging) {
        if (target) drop(target);
        setSource(null);
      }
      reset();
    }
    document.addEventListener('pointerdown', begin, { ...opts, capture: true });
    window.addEventListener('pointermove', move, opts);
    window.addEventListener('pointerup', end, opts);
    window.addEventListener('pointercancel', cancel, opts);
    window.addEventListener('blur', cancel, opts);
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') cancel();
      },
      opts,
    );
    // 只在长按成立后接管滚动，普通扫动交给系统。
    root.addEventListener(
      'touchmove',
      (e) => {
        if (held && e.cancelable) e.preventDefault();
      },
      { ...opts, passive: false },
    );
    root.addEventListener(
      'contextmenu',
      (e) => {
        if ((e.target as Element).closest(sourceSelector)) e.preventDefault();
      },
      opts,
    );
    root.addEventListener(
      'click',
      (e) => {
        if (blockClick && e.detail !== 0) {
          e.preventDefault();
          e.stopPropagation();
          blockClick = false;
        }
      },
      { ...opts, capture: true },
    );
    return () => {
      reset();
      abort.abort();
    };
  }, [pane]);
  useEffect(() => {
    if (!source) return;
    source.classList.add('survey-held');
    return () => source.classList.remove('survey-held');
  }, [source]);
  if (!source) return null;
  return (
    <aside
      className="survey-arrange"
      aria-label="快速整理"
      onClick={(e) => {
        if ((e.target as Element).closest('button')) setSource(null);
      }}
    >
      <span ref={preview} className="survey-drag-preview" aria-hidden="true" hidden>
        {item && thumbs[item.id] ? (
          <img src={thumbs[item.id]} alt="" />
        ) : item?.kind === 'audio' ? (
          '语音'
        ) : (
          '素材'
        )}
      </span>
      <div>
        {item && thumbs[item.id] && <img src={thumbs[item.id]} alt="" />}
        <strong>
          {item
            ? item.kind === 'audio'
              ? '语音'
              : item.kind === 'video'
                ? '视频'
                : '照片'
            : '关联素材 ' + linked.length + ' 项'}
        </strong>
        {item ? (
          <>
            <button onClick={() => select([item.id])}>多选</button>
            <button
              className={item.excluded ? '' : 'discard'}
              onClick={() => onBatchExclude([item.id], !item.excluded)}
            >
              {item.excluded ? '恢复' : '移到废片'}
            </button>
          </>
        ) : (
          <button disabled={!linked.length} onClick={() => select(linked)}>
            整理关联素材
          </button>
        )}
        <button aria-label="关闭快速整理">
          <IconClose size={18} />
        </button>
      </div>
      {canGroup && (
        <div aria-label="移至分组">
          <button data-drop-group="new" onClick={() => assign('new')}>
            <IconPlus /> 新建分组
          </button>
          {project.subjects.map((s) => (
            <button
              key={s.id}
              data-drop-group={s.id}
              disabled={s.id === item.subjectId}
              onClick={() => assign(s.id)}
            >
              {s.name}
            </button>
          ))}
          {item.subjectId && (
            <button data-drop-group="" onClick={() => assign('')}>
              待归位
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
