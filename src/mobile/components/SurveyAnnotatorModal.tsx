import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FIELD_SURVEY_OVERLAY_PALETTE } from '../../design-tokens/domains.js';
import {
  computeWorkingDimensions,
  formatOffsetMMSS,
  formatTimeParts,
  navIndex,
  neighborOf,
  type DimensionAnnotation,
  type DimensionUnit,
  type MeasureConfidence,
  type MediaAssetMeta,
  type SurveyAnchorView,
  type SurveyFindingTag,
  type SurveyNavItem,
  type SurveyPin,
  type SurveySubject,
} from '../../utils/fieldSurvey';
import { createId } from '../survey/surveyStore';
import { triggerHaptic } from '../survey/haptics';
import { readMediaBlob } from '../survey/mediaVault';
import SurveyMagnifierLoupe, { type LoupePoint } from './SurveyMagnifierLoupe';
import SurveyVoiceRecorder from './SurveyVoiceRecorder';
import { IconClose } from './Icons';

interface SurveyAnnotatorModalProps {
  projectId: string;
  item: MediaAssetMeta;
  subjects: SurveySubject[];
  anchorView?: SurveyAnchorView;
  /** 上下滑 / ‹ › 切换的导航序列（时间轴展示顺序，含废片过滤规则） */
  navItems?: SurveyNavItem[];
  onNavigate?: (mediaId: string) => void;
  onClose: () => void;
  onUpdateMedia: (updated: MediaAssetMeta) => void;
  onAssignSubject: (mediaId: string, subjectId: string | undefined, pinId?: string) => void;
  onSetAsAnchorView: (mediaId: string, subjectId: string) => void;
  onAddPin: (anchorViewId: string, pin: SurveyPin) => void;
  onUpdatePin: (
    anchorViewId: string,
    pinId: string,
    patch: { title?: string; note?: string; tags?: SurveyFindingTag[]; xNorm?: number; yNorm?: number },
  ) => void;
  onDeletePin: (anchorViewId: string, pinId: string) => void;
  onCaptureVideoFrame: (
    videoItem: MediaAssetMeta,
    frameBlob: Blob,
    frameTimeSec: number,
    asAnchorView: boolean,
  ) => Promise<void>;
  onAddVoiceNote: (
    parentItem: MediaAssetMeta,
    audioBlob: Blob,
    durationSec: number,
    ext: string,
  ) => Promise<void>;
  onNotify?: (msg: string) => void;
}

type ToolMode = 'view' | 'pin' | 'dimension';

const TAG_META: Array<{ key: SurveyFindingTag; label: string }> = [
  { key: 'risk', label: '风险' },
  { key: 'question', label: '疑问' },
  { key: 'highlight', label: '亮点' },
];

const CONFIDENCE_META: Array<{ key: MeasureConfidence; label: string }> = [
  { key: 'measured', label: '实测' },
  { key: 'estimated', label: '估算' },
  { key: 'pending_scale_read', label: '待看尺读数' },
];

const UNITS: DimensionUnit[] = ['mm', 'cm', 'm', '°'];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** 上下滑切换的触发阈值；到边界时只做橡皮筋反馈，不切换 */
const SWIPE_NAV_PX = 60;
/** 已在第一条仍继续下拉：沿用整窗下拉关闭（原语义） */
const SWIPE_DISMISS_PX = 80;
/** 到边界仍继续拖拽时的阻尼系数 */
const SWIPE_EDGE_DAMPING = 0.35;

const EMPTY_NAV_ITEMS: SurveyNavItem[] = [];

function formatVideoTime(sec: number): string {
  const whole = Math.floor(Math.max(0, sec));
  const tenths = Math.floor((Math.max(0, sec) - whole) * 10);
  return `${formatOffsetMMSS(whole)}.${tenths}`;
}

const SurveyAnnotatorModal: React.FC<SurveyAnnotatorModalProps> = ({
  projectId,
  item,
  subjects,
  anchorView,
  navItems = EMPTY_NAV_ITEMS,
  onNavigate,
  onClose,
  onUpdateMedia,
  onAssignSubject,
  onSetAsAnchorView,
  onAddPin,
  onUpdatePin,
  onDeletePin,
  onCaptureVideoFrame,
  onAddVoiceNote,
  onNotify,
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [mode, setMode] = useState<ToolMode>(anchorView ? 'pin' : item.kind === 'photo' ? 'dimension' : 'view');
  const [draftStart, setDraftStart] = useState<{ xNorm: number; yNorm: number } | null>(null);
  const [draftEnd, setDraftEnd] = useState<{ xNorm: number; yNorm: number } | null>(null);
  const [dimLabel, setDimLabel] = useState('');
  const [dimValue, setDimValue] = useState('');
  const [dimUnit, setDimUnit] = useState<DimensionUnit>('mm');
  const [dimConfidence, setDimConfidence] = useState<MeasureConfidence>('measured');
  const [caption, setCaption] = useState(item.caption ?? '');

  // 图钉选中编辑状态
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [pinTitleDraft, setPinTitleDraft] = useState('');
  const [pinNoteDraft, setPinNoteDraft] = useState('');

  // 2.5x 放大镜状态
  const [loupePoint, setLoupePoint] = useState<LoupePoint | null>(null);

  // 看大图双指捏合缩放 / 平移 / 下拉关闭
  const [zoomScale, setZoomScale] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dismissOffsetY, setDismissOffsetY] = useState(0);

  // 1x 上下滑切换素材时的舞台位移反馈（松手回弹）
  const [swipeOffsetY, setSwipeOffsetY] = useState(0);

  // 宽屏（Duo）操作面板默认收起，只留全屏大图；同一次弹窗内切换素材保持该状态
  const [panelOpen, setPanelOpen] = useState(false);

  // 语音备注录制中禁止切换素材（切走会强制停录并丢掉这段语音）
  const [voiceActive, setVoiceActive] = useState(false);

  // 视频当前时间与截帧中状态
  const [videoTimeSec, setVideoTimeSec] = useState(0);
  const [capturingFrame, setCapturingFrame] = useState(false);

  // 导航序列：当前素材的相邻项。序列为空或当前素材不在其中时两者皆为 null，
  // 此时上下滑退化为「下拉关闭」原语义。
  const navTotal = navItems.length;
  const currentNavIndex = navIndex(navItems, item.id);
  const prevNav = neighborOf(navItems, item.id, -1);
  const nextNav = neighborOf(navItems, item.id, 1);
  const showNavBar = navTotal > 0 && currentNavIndex >= 0;
  const currentNav = currentNavIndex >= 0 ? navItems[currentNavIndex] : undefined;
  // 跨天切换时靠 dayKey 让用户看出日期变了；时间不可信（file_mtime）不编日期
  const navTimeLabel = currentNav
    ? currentNav.dayKey
      ? `${currentNav.dayKey.slice(5)} ${formatTimeParts(currentNav.timestampMs).hm}`
      : '时间未知'
    : '';

  const imgRef = useRef<HTMLImageElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; scale: number } | null>(null);
  const panStartRef = useRef<{ x: number; y: number; startPanX: number; startPanY: number } | null>(null);
  const lastTapRef = useRef<number>(0);
  const draggingDimRef = useRef<{ pointerId: number; start: { xNorm: number; yNorm: number }; moved: boolean } | null>(null);
  const draggingPinRef = useRef<{ pointerId: number; pinId: string; moved: boolean } | null>(null);
  // 标记「这次 item 变化来自上下滑切换」，重置 useEffect 据此保持看图模式
  const navSwitchRef = useRef(false);

  useEffect(() => {
    setCaption(item.caption ?? '');
  }, [item.id, item.caption]);

  useEffect(() => {
    // 上下滑切过来的照片保持「看图」模式，否则每滑一条都要再点一次「看图缩放」才能继续滑
    const viaSwipe = navSwitchRef.current;
    navSwitchRef.current = false;
    setMode(
      viaSwipe && item.kind === 'photo'
        ? 'view'
        : anchorView
          ? 'pin'
          : item.kind === 'photo'
            ? 'dimension'
            : 'view',
    );
    setDraftStart(null);
    setDraftEnd(null);
    setSelectedPinId(null);
    setZoomScale(1);
    setPan({ x: 0, y: 0 });
    setDismissOffsetY(0);
    setSwipeOffsetY(0);
    setLoupePoint(null);
  }, [item.id, item.kind, anchorView]);

  useEffect(() => {
    let alive = true;
    let url: string | null = null;
    setObjectUrl(null);
    void readMediaBlob(projectId, item.id).then((blob) => {
      if (!alive || !blob) return;
      url = URL.createObjectURL(blob);
      setObjectUrl(url);
    });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [projectId, item.id]);

  // 同步选中图钉的标题/备注草稿
  useEffect(() => {
    if (!anchorView || !selectedPinId) return;
    const p = anchorView.pins.find((x) => x.id === selectedPinId);
    if (p) {
      setPinTitleDraft(p.title ?? '');
      setPinNoteDraft(p.note ?? '');
    } else {
      setSelectedPinId(null);
    }
  }, [anchorView, selectedPinId]);

  const flushCaption = useCallback(() => {
    const trimmed = caption.trim();
    if (trimmed !== (item.caption ?? '')) {
      onUpdateMedia({ ...item, caption: trimmed || undefined });
    }
  }, [caption, item, onUpdateMedia]);

  const handleSafeClose = useCallback(() => {
    flushCaption();
    onClose();
  }, [flushCaption, onClose]);

  /**
   * 切换到相邻素材：先落盘当前文字备注，语音备注录制中直接拦住（切走 = 停录并丢这段语音）。
   */
  const goToMedia = useCallback(
    (targetId: string) => {
      flushCaption();
      if (voiceActive) {
        onNotify?.('请先停止语音备注');
        return;
      }
      navSwitchRef.current = true;
      triggerHaptic('light');
      onNavigate?.(targetId);
    },
    [flushCaption, voiceActive, onNavigate, onNotify],
  );

  // 以真实 <img> 的 bounding box 计算归一化坐标（已随 CSS transform 缩放自动对应，零黑边偏移）
  const getNormCoords = (clientX: number, clientY: number) => {
    const el = imgRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      xNorm: clamp((clientX - rect.left) / rect.width, 0, 1),
      yNorm: clamp((clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (item.kind !== 'photo') return;

    // 1. 拉尺寸线模式：单指拖拽 + 2.5x 放大镜（同时兼容轻点起点再轻点终点）
    if (mode === 'dimension') {
      const pt = getNormCoords(e.clientX, e.clientY);
      if (!pt) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      draggingDimRef.current = { pointerId: e.pointerId, start: pt, moved: false };
      setLoupePoint({ ...pt, clientX: e.clientX, clientY: e.clientY });
      if (!draftStart || draftEnd) {
        setDraftStart(pt);
        setDraftEnd(null);
      }
      return;
    }

    // 2. 打图钉模式：点击空白直接落 #号图钉
    if (mode === 'pin' && anchorView) {
      if (draggingPinRef.current) return;
      const pt = getNormCoords(e.clientX, e.clientY);
      if (!pt) return;
      const nextNum = anchorView.pins.reduce((max, p) => Math.max(max, p.number), 0) + 1;
      const newPin: SurveyPin = {
        id: createId('pin'),
        number: nextNum,
        xNorm: pt.xNorm,
        yNorm: pt.yNorm,
        tags: [],
        mediaIds: [],
      };
      onAddPin(anchorView.id, newPin);
      setSelectedPinId(newPin.id);
      triggerHaptic('light');
      return;
    }

    // 3. 看图模式：双指捏合缩放、双击切换、单指平移或 1x 下拉关闭
    if (mode === 'view') {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      e.currentTarget.setPointerCapture(e.pointerId);

      if (activePointersRef.current.size === 2) {
        const pts = [...activePointersRef.current.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pinchStartRef.current = { dist, scale: zoomScale };
        panStartRef.current = null;
        return;
      }

      if (activePointersRef.current.size === 1) {
        const now = Date.now();
        if (now - lastTapRef.current < 260) {
          lastTapRef.current = 0;
          if (zoomScale > 1.05) {
            setZoomScale(1);
            setPan({ x: 0, y: 0 });
          } else {
            setZoomScale(2.2);
          }
          triggerHaptic('light');
          return;
        }
        lastTapRef.current = now;
        panStartRef.current = {
          x: e.clientX,
          y: e.clientY,
          startPanX: pan.x,
          startPanY: pan.y,
        };
      }
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    // 拖拽尺寸线端点
    if (draggingDimRef.current && draggingDimRef.current.pointerId === e.pointerId) {
      const pt = getNormCoords(e.clientX, e.clientY);
      if (!pt) return;
      const distNorm = Math.hypot(
        pt.xNorm - draggingDimRef.current.start.xNorm,
        pt.yNorm - draggingDimRef.current.start.yNorm,
      );
      if (distNorm > 0.015) {
        draggingDimRef.current.moved = true;
      }
      setDraftEnd(pt);
      setLoupePoint({ ...pt, clientX: e.clientX, clientY: e.clientY });
      return;
    }

    // 拖动已有图钉改位
    if (draggingPinRef.current && draggingPinRef.current.pointerId === e.pointerId && anchorView) {
      const pt = getNormCoords(e.clientX, e.clientY);
      if (!pt) return;
      draggingPinRef.current.moved = true;
      onUpdatePin(anchorView.id, draggingPinRef.current.pinId, {
        xNorm: pt.xNorm,
        yNorm: pt.yNorm,
      });
      setLoupePoint({ ...pt, clientX: e.clientX, clientY: e.clientY });
      return;
    }

    // 双指捏合 / 单指平移 / 1x 下拉关闭
    if (mode === 'view' && activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activePointersRef.current.size === 2 && pinchStartRef.current) {
        const pts = [...activePointersRef.current.values()];
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (pinchStartRef.current.dist > 10) {
          const nextScale = clamp((dist / pinchStartRef.current.dist) * pinchStartRef.current.scale, 1, 4);
          setZoomScale(nextScale);
          if (nextScale <= 1.02) setPan({ x: 0, y: 0 });
        }
        return;
      }

      if (activePointersRef.current.size === 1 && panStartRef.current) {
        const dx = e.clientX - panStartRef.current.x;
        const dy = e.clientY - panStartRef.current.y;
        if (zoomScale > 1.05) {
          setPan({ x: panStartRef.current.startPanX + dx, y: panStartRef.current.startPanY + dy });
          return;
        }
        // 1x：纵向拖动才参与「切换素材 / 下拉关闭」，横向留给后续手势，不做反馈
        if (Math.abs(dy) < Math.abs(dx)) {
          setSwipeOffsetY(0);
          setDismissOffsetY(0);
          return;
        }
        const hasTarget = dy > 0 ? Boolean(prevNav) : Boolean(nextNav);
        if (dy > 0 && !prevNav) {
          // 已在第一条：沿用整窗下拉关闭的位移与淡出反馈
          setSwipeOffsetY(0);
          setDismissOffsetY(Math.min(180, dy));
        } else {
          setDismissOffsetY(0);
          // 有相邻素材时 1:1 跟手，到边界则加阻尼做橡皮筋
          setSwipeOffsetY(hasTarget ? dy : dy * SWIPE_EDGE_DAMPING);
        }
      }
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingDimRef.current && draggingDimRef.current.pointerId === e.pointerId) {
      const pt = getNormCoords(e.clientX, e.clientY);
      const drag = draggingDimRef.current;
      draggingDimRef.current = null;
      setLoupePoint(null);

      if (drag.moved && pt) {
        setDraftStart(drag.start);
        setDraftEnd(pt);
        triggerHaptic('light');
      } else if (pt && draftStart && !draftEnd && drag.start !== draftStart) {
        // 兼容两下轻点连线（起点→终点）
        setDraftEnd(pt);
        triggerHaptic('light');
      }
      return;
    }

    if (draggingPinRef.current && draggingPinRef.current.pointerId === e.pointerId) {
      draggingPinRef.current = null;
      setLoupePoint(null);
      return;
    }

    if (mode === 'view') {
      activePointersRef.current.delete(e.pointerId);
      if (activePointersRef.current.size < 2) pinchStartRef.current = null;
      if (activePointersRef.current.size === 0) {
        const start = panStartRef.current;
        panStartRef.current = null;
        const dx = start ? e.clientX - start.x : 0;
        const dy = start ? e.clientY - start.y : 0;
        setSwipeOffsetY(0);
        // 放大后（zoom > 1.05）只平移，不切换也不关闭
        if (zoomScale <= 1.05 && Math.abs(dy) >= Math.abs(dx)) {
          if (dy <= -SWIPE_NAV_PX && nextNav) {
            setDismissOffsetY(0);
            goToMedia(nextNav.id);
            return;
          }
          if (dy >= SWIPE_NAV_PX && prevNav) {
            setDismissOffsetY(0);
            goToMedia(prevNav.id);
            return;
          }
          // 已在第一条仍继续下拉：沿用整窗下拉关闭（原 80px 阈值）
          if (dy > 0 && !prevNav && dismissOffsetY > SWIPE_DISMISS_PX) {
            handleSafeClose();
            return;
          }
        }
        setDismissOffsetY(0);
      }
    }
  };

  const handleConfirmDimension = () => {
    if (!draftStart || !draftEnd) return;
    const parsedNum = dimValue.trim() === '' ? null : Number(dimValue.trim());
    const finalConfidence: MeasureConfidence =
      parsedNum === null || !Number.isFinite(parsedNum) ? 'pending_scale_read' : dimConfidence;
    const nextDim: DimensionAnnotation = {
      id: createId('dim'),
      p1: draftStart,
      p2: draftEnd,
      label: dimLabel.trim() || undefined,
      value: finalConfidence === 'pending_scale_read' ? null : parsedNum,
      unit: dimUnit,
      confidence: finalConfidence,
      createdAtMs: Date.now(),
    };
    onUpdateMedia({
      ...item,
      role: item.role === 'unclassified' ? 'closeup' : item.role,
      dimensions: [...item.dimensions, nextDim],
    });
    setDraftStart(null);
    setDraftEnd(null);
    setDimLabel('');
    setDimValue('');
    triggerHaptic('medium');
  };

  const handleRemoveDimension = (dimId: string) => {
    onUpdateMedia({
      ...item,
      dimensions: item.dimensions.filter((d) => d.id !== dimId),
    });
  };

  const toggleTag = (tag: SurveyFindingTag) => {
    const exists = item.tags.includes(tag);
    onUpdateMedia({
      ...item,
      tags: exists ? item.tags.filter((t) => t !== tag) : [...item.tags, tag],
    });
    triggerHaptic('light');
  };

  const handleVideoFrameExtract = async (asAnchorView: boolean) => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      onNotify?.('请先播放或加载视频画面后再截帧');
      return;
    }
    setCapturingFrame(true);
    try {
      const { width, height } = computeWorkingDimensions(video.videoWidth, video.videoHeight);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 不可用');
      ctx.drawImage(video, 0, 0, width, height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9),
      );
      if (!blob) throw new Error('截帧编码失败');
      triggerHaptic('medium');
      await onCaptureVideoFrame(item, blob, video.currentTime || 0, asAnchorView);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '视频截帧失败');
    } finally {
      setCapturingFrame(false);
    }
  };

  const currentSubject = subjects.find((s) => s.id === item.subjectId);
  const availablePins: Array<{ pin: SurveyPin; viewTitle: string }> = [];
  if (currentSubject) {
    for (const v of currentSubject.anchorViews) {
      for (const p of v.pins) {
        availablePins.push({ pin: p, viewTitle: v.title });
      }
    }
  }
  const selectedPin = anchorView?.pins.find((p) => p.id === selectedPinId);

  const togglePinTag = (tag: SurveyFindingTag) => {
    if (!anchorView || !selectedPin) return;
    const exists = selectedPin.tags.includes(tag);
    onUpdatePin(anchorView.id, selectedPin.id, {
      tags: exists ? selectedPin.tags.filter((t) => t !== tag) : [...selectedPin.tags, tag],
    });
    triggerHaptic('light');
  };

  return (
    <div
      className="m-survey-modal"
      role="dialog"
      aria-modal="true"
      aria-label="素材标注与编辑"
      style={
        dismissOffsetY > 0
          ? { transform: `translateY(${dismissOffsetY}px)`, opacity: Math.max(0.65, 1 - dismissOffsetY / 420) }
          : undefined
      }
    >
      <header className="m-survey-modal-header">
        <button type="button" className="m-btn m-btn-ghost" onClick={handleSafeClose}>
          <IconClose size={16} /> 关闭
        </button>
        <div className="m-survey-modal-title">
          {item.role === 'overview'
            ? '全景基准图'
            : item.kind === 'video'
              ? '视频'
              : item.kind === 'audio'
                ? '语音备注'
                : '照片标注'}
        </div>
        <div className="m-survey-modal-actions">
          {/* 宽屏（Duo）才出现的操作面板开关；窄屏由 CSS 隐藏，布局与原来一致 */}
          <button
            type="button"
            className="m-btn m-btn-ghost m-survey-panel-toggle"
            aria-expanded={panelOpen}
            onClick={() => setPanelOpen((open) => !open)}
          >
            {panelOpen ? '收起' : '编辑'}
          </button>
          <button
            type="button"
            className={`m-btn ${item.excluded ? 'm-btn-primary' : 'm-btn-ghost'}`}
            onClick={() => onUpdateMedia({ ...item, excluded: !item.excluded })}
          >
            {item.excluded ? '恢复' : '标为废片'}
          </button>
        </div>
      </header>

      <div className={`m-survey-modal-body ${panelOpen ? 'm-survey-modal-body-open' : ''}`}>
        {/* 媒体展示与精确坐标画布（无黑边，彻底消除竖屏坐标偏移） */}
        <div className="m-survey-stage-wrap">
          {showNavBar && (
            <div className="m-survey-nav-overlay">
              <div className="m-survey-nav-bar">
                <button
                  type="button"
                  className="m-survey-nav-btn"
                  aria-label="上一条"
                  disabled={!prevNav}
                  onClick={() => prevNav && goToMedia(prevNav.id)}
                >
                  ‹
                </button>
                <span className="m-survey-nav-pos">{`${currentNavIndex + 1} / ${navTotal}`}</span>
                <button
                  type="button"
                  className="m-survey-nav-btn"
                  aria-label="下一条"
                  disabled={!nextNav}
                  onClick={() => nextNav && goToMedia(nextNav.id)}
                >
                  ›
                </button>
                {navTimeLabel && <span className="m-survey-nav-time">{navTimeLabel}</span>}
              </div>
              {item.kind === 'photo' && (
                <div className="m-survey-nav-hint">上滑下一条 · 下滑上一条</div>
              )}
            </div>
          )}
          {item.kind === 'photo' ? (
            <div
              className="m-survey-stage"
              style={
                zoomScale > 1.01 || pan.x !== 0 || pan.y !== 0 || swipeOffsetY !== 0
                  ? {
                      transform: `translate(${pan.x}px, ${pan.y + swipeOffsetY}px) scale(${zoomScale})`,
                    }
                  : undefined
              }
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerUp}
            >
              {objectUrl ? (
                <img
                  ref={imgRef}
                  src={objectUrl}
                  alt={item.caption ?? item.originalRelPath}
                  className="m-survey-stage-img"
                  draggable={false}
                />
              ) : (
                <div className="m-empty">正在加载原图…</div>
              )}
              <svg className="m-survey-overlay" viewBox="0 0 100 100" preserveAspectRatio="none">
                {item.dimensions.map((d) => (
                  <g key={d.id}>
                    <line
                      x1={d.p1.xNorm * 100}
                      y1={d.p1.yNorm * 100}
                      x2={d.p2.xNorm * 100}
                      y2={d.p2.yNorm * 100}
                      stroke={FIELD_SURVEY_OVERLAY_PALETTE.strokeOuter}
                      strokeWidth="1.6"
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
                      strokeWidth="0.8"
                    />
                  </g>
                ))}
                {draftStart && draftEnd && (
                  <line
                    x1={draftStart.xNorm * 100}
                    y1={draftStart.yNorm * 100}
                    x2={draftEnd.xNorm * 100}
                    y2={draftEnd.yNorm * 100}
                    stroke={FIELD_SURVEY_OVERLAY_PALETTE.dimDraft}
                    strokeWidth="1.2"
                    strokeDasharray="2 1"
                  />
                )}
              </svg>
              {draftStart && (
                <span
                  className="m-survey-dot"
                  style={{ left: `${draftStart.xNorm * 100}%`, top: `${draftStart.yNorm * 100}%` }}
                />
              )}
              {draftEnd && (
                <span
                  className="m-survey-dot"
                  style={{ left: `${draftEnd.xNorm * 100}%`, top: `${draftEnd.yNorm * 100}%` }}
                />
              )}
              {anchorView?.pins.map((pin) => (
                <button
                  key={pin.id}
                  type="button"
                  className={`m-survey-pin ${pin.tags.includes('risk') ? 'm-survey-pin-risk' : ''} ${
                    selectedPinId === pin.id ? 'm-survey-pin-selected' : ''
                  }`}
                  style={{ left: `${pin.xNorm * 100}%`, top: `${pin.yNorm * 100}%` }}
                  aria-label={`图钉 ${pin.number}`}
                  onPointerDown={(ev) => {
                    ev.stopPropagation();
                    setSelectedPinId(pin.id);
                    if (mode === 'pin' && anchorView) {
                      ev.currentTarget.setPointerCapture(ev.pointerId);
                      draggingPinRef.current = { pointerId: ev.pointerId, pinId: pin.id, moved: false };
                      const pt = getNormCoords(ev.clientX, ev.clientY);
                      if (pt) setLoupePoint({ ...pt, clientX: ev.clientX, clientY: ev.clientY });
                    }
                  }}
                  onPointerMove={(ev) => {
                    if (draggingPinRef.current && draggingPinRef.current.pointerId === ev.pointerId && anchorView) {
                      ev.stopPropagation();
                      const pt = getNormCoords(ev.clientX, ev.clientY);
                      if (!pt) return;
                      draggingPinRef.current.moved = true;
                      onUpdatePin(anchorView.id, pin.id, { xNorm: pt.xNorm, yNorm: pt.yNorm });
                      setLoupePoint({ ...pt, clientX: ev.clientX, clientY: ev.clientY });
                    }
                  }}
                  onPointerUp={(ev) => {
                    if (draggingPinRef.current && draggingPinRef.current.pointerId === ev.pointerId) {
                      ev.stopPropagation();
                      draggingPinRef.current = null;
                      setLoupePoint(null);
                    }
                  }}
                >
                  #{pin.number}
                </button>
              ))}
            </div>
          ) : item.kind === 'video' ? (
            objectUrl ? (
              <video
                ref={videoRef}
                src={objectUrl}
                controls
                playsInline
                className="m-survey-video"
                onTimeUpdate={(e) => setVideoTimeSec(e.currentTarget.currentTime)}
              />
            ) : (
              <div className="m-empty">正在加载视频…</div>
            )
          ) : objectUrl ? (
            <div style={{ width: '100%', padding: '20px 14px' }}>
              <audio src={objectUrl} controls className="m-survey-audio-player" />
            </div>
          ) : (
            <div className="m-empty">正在加载音频…</div>
          )}
        </div>

        {/* 舞台以外的全部操作内容：窄屏 display:contents 参与 body 的纵向流（gap 12 照旧），
            宽屏（Duo）默认收起，点「编辑」才作为右栏出现 */}
        <div className="m-survey-modal-side">
          {/* 照片模式切换栏 */}
          {item.kind === 'photo' && (
            <div className="m-survey-mode-bar">
              <button
                type="button"
                className={`m-chip ${mode === 'view' ? 'm-chip-active' : ''}`}
                onClick={() => {
                  setMode('view');
                  setLoupePoint(null);
                }}
              >
                看图缩放{zoomScale > 1.05 ? ` (${zoomScale.toFixed(1)}x)` : ''}
              </button>
              <button
                type="button"
                className={`m-chip ${mode === 'dimension' ? 'm-chip-active' : ''}`}
                onClick={() => {
                  setMode('dimension');
                  setZoomScale(1);
                  setPan({ x: 0, y: 0 });
                  setDraftStart(null);
                  setDraftEnd(null);
                }}
              >
                拖拽拉尺寸线
              </button>
              {anchorView ? (
                <button
                  type="button"
                  className={`m-chip ${mode === 'pin' ? 'm-chip-active' : ''}`}
                  onClick={() => {
                    setMode('pin');
                    setZoomScale(1);
                    setPan({ x: 0, y: 0 });
                  }}
                >
                  打/拖图钉
                </button>
              ) : (
                item.subjectId && (
                  <button
                    type="button"
                    className="m-chip"
                    onClick={() => {
                      onSetAsAnchorView(item.id, item.subjectId!);
                      setMode('pin');
                    }}
                  >
                    设为本组全景底图
                  </button>
                )
              )}
            </div>
          )}

          {/* 视频进度条一键截帧操作 */}
          {item.kind === 'video' && (
            <section className="m-card">
              <div className="m-survey-section-title">
                视频截帧（当前 {formatVideoTime(videoTimeSec)}）
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="m-btn m-btn-primary"
                  disabled={capturingFrame || !objectUrl}
                  onClick={() => void handleVideoFrameExtract(true)}
                >
                  {capturingFrame ? '截帧中…' : '截当前帧为全景底图'}
                </button>
                <button
                  type="button"
                  className="m-btn"
                  disabled={capturingFrame || !objectUrl}
                  onClick={() => void handleVideoFrameExtract(false)}
                >
                  截当前帧为特写图
                </button>
              </div>
              <div className="m-subtitle" style={{ marginTop: 6 }}>
                拖动视频进度条停在关键画面后点击截帧，将自动继承拍摄时刻与定位，可直接打图钉或拉尺寸线。
              </div>
            </section>
          )}

          {/* 尺寸输入抽屉 */}
          {draftStart && draftEnd && (
            <section className="m-card m-survey-sheet">
              <div style={{ fontWeight: 600, marginBottom: 8 }}>填写尺寸标线</div>
              <div className="m-survey-input-row">
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="数值（留空=待看尺读数）"
                  value={dimValue}
                  onChange={(e) => setDimValue(e.target.value)}
                  className="m-survey-input"
                />
                <select
                  value={dimUnit}
                  onChange={(e) => setDimUnit(e.target.value as DimensionUnit)}
                  className="m-survey-select"
                  aria-label="单位"
                >
                  {UNITS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                placeholder="可选名称，如 门框净宽 / 防撞块厚度"
                value={dimLabel}
                onChange={(e) => setDimLabel(e.target.value)}
                className="m-survey-input"
                style={{ marginTop: 8 }}
              />
              <div className="m-survey-chip-row" style={{ marginTop: 8 }}>
                {CONFIDENCE_META.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    className={`m-chip ${dimConfidence === c.key ? 'm-chip-active' : ''}`}
                    onClick={() => setDimConfidence(c.key)}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <div className="m-survey-actions" style={{ marginTop: 10 }}>
                <button
                  type="button"
                  className="m-btn m-btn-ghost"
                  onClick={() => {
                    setDraftStart(null);
                    setDraftEnd(null);
                  }}
                >
                  取消
                </button>
                <button type="button" className="m-btn m-btn-primary" onClick={handleConfirmDimension}>
                  保存标线
                </button>
              </div>
            </section>
          )}

          {/* 选中图钉轻量编辑卡片 */}
          {anchorView && selectedPin && (
            <section className="m-card m-survey-sheet">
              <div className="m-survey-section-title">编辑图钉 #{selectedPin.number}</div>
              <input
                type="text"
                className="m-survey-input"
                placeholder="测点名称，如 冷机排水管接头"
                value={pinTitleDraft}
                onChange={(e) => setPinTitleDraft(e.target.value)}
                onBlur={() => onUpdatePin(anchorView.id, selectedPin.id, { title: pinTitleDraft })}
              />
              <input
                type="text"
                className="m-survey-input"
                style={{ marginTop: 8 }}
                placeholder="补充说明（可选）"
                value={pinNoteDraft}
                onChange={(e) => setPinNoteDraft(e.target.value)}
                onBlur={() => onUpdatePin(anchorView.id, selectedPin.id, { note: pinNoteDraft })}
              />
              <div className="m-survey-chip-row" style={{ marginTop: 8 }}>
                {TAG_META.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className={`m-chip ${selectedPin.tags.includes(t.key) ? 'm-chip-active' : ''}`}
                    onClick={() => togglePinTag(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* 已有尺寸列表 */}
          {item.dimensions.length > 0 && (
            <section className="m-card">
              <div className="m-survey-section-title">已标尺寸（{item.dimensions.length}）</div>
              {item.dimensions.map((d) => (
                <div key={d.id} className="m-survey-list-row">
                  <span>
                    {d.label ? `${d.label}：` : ''}
                    <strong>{d.value !== null ? `${d.value} ${d.unit}` : '待看尺读数'}</strong>
                  </span>
                  <button
                    type="button"
                    className="m-btn m-btn-ghost"
                    onClick={() => handleRemoveDimension(d.id)}
                  >
                    删除
                  </button>
                </div>
              ))}
            </section>
          )}

          {/* 已有图钉列表 */}
          {anchorView && anchorView.pins.length > 0 && (
            <section className="m-card">
              <div className="m-survey-section-title">全景图钉（{anchorView.pins.length}）</div>
              {anchorView.pins.map((p) => (
                <div key={p.id} className="m-survey-list-row">
                  <button
                    type="button"
                    className="m-btn m-btn-ghost"
                    style={{ padding: '2px 4px', textAlign: 'left' }}
                    onClick={() => setSelectedPinId(p.id)}
                  >
                    <strong>#{p.number}</strong> {p.title || '未命名测点'}（{p.mediaIds.length} 条素材）
                  </button>
                  <button
                    type="button"
                    className="m-btn m-btn-ghost"
                    onClick={() => {
                      onDeletePin(anchorView.id, p.id);
                      if (selectedPinId === p.id) setSelectedPinId(null);
                    }}
                  >
                    移除
                  </button>
                </div>
              ))}
            </section>
          )}

          {/* 归属对象、图钉、短语音备注、标签与文字备注 */}
          <section className="m-card">
            <div className="m-survey-section-title">归属与标记</div>
            <label className="m-survey-field">
              <span>所属对象</span>
              <select
                className="m-survey-select"
                value={item.subjectId ?? ''}
                onChange={(e) => onAssignSubject(item.id, e.target.value || undefined, undefined)}
              >
                <option value="">待归位槽</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {String(s.order).padStart(2, '0')}_{s.name}
                    {s.conditionTag ? ` (${s.conditionTag})` : ''}
                  </option>
                ))}
              </select>
            </label>

            {availablePins.length > 0 && !anchorView && (
              <label className="m-survey-field" style={{ marginTop: 8 }}>
                <span>挂载图钉</span>
                <select
                  className="m-survey-select"
                  value={item.pinId ?? ''}
                  onChange={(e) => onAssignSubject(item.id, item.subjectId, e.target.value || undefined)}
                >
                  <option value="">不挂图钉（对象直属）</option>
                  {availablePins.map(({ pin, viewTitle }) => (
                    <option key={pin.id} value={pin.id}>
                      #{pin.number} {pin.title || viewTitle}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="m-survey-chip-row" style={{ marginTop: 10 }}>
              {TAG_META.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={`m-chip ${item.tags.includes(t.key) ? 'm-chip-active' : ''}`}
                  onClick={() => toggleTag(t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <input
              type="text"
              className="m-survey-input"
              style={{ marginTop: 10 }}
              placeholder="简短备注（自动参与命名与 INDEX.md）"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              onBlur={flushCaption}
            />

            {item.kind !== 'audio' && (
              <div style={{ marginTop: 10 }}>
                <SurveyVoiceRecorder
                  onRecorded={(blob, dur, ext) => onAddVoiceNote(item, blob, dur, ext)}
                  onNotify={onNotify}
                  onRecordingChange={setVoiceActive}
                />
              </div>
            )}
          </section>
        </div>
      </div>

      {/* 2.5x 悬浮放大镜准星 */}
      <SurveyMagnifierLoupe imgEl={imgRef.current} point={loupePoint} />
    </div>
  );
};

export default SurveyAnnotatorModal;
