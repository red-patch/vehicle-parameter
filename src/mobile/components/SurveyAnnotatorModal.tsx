import React, { useEffect, useRef, useState } from 'react';
import type {
  DimensionAnnotation,
  DimensionUnit,
  MeasureConfidence,
  MediaAssetMeta,
  SurveyAnchorView,
  SurveyFindingTag,
  SurveyPin,
  SurveySubject,
} from '../../utils/fieldSurvey';
import { createId } from '../survey/surveyStore';
import { readMediaBlob } from '../survey/mediaVault';
import { IconClose } from './Icons';

interface SurveyAnnotatorModalProps {
  projectId: string;
  item: MediaAssetMeta;
  subjects: SurveySubject[];
  anchorView?: SurveyAnchorView;
  onClose: () => void;
  onUpdateMedia: (updated: MediaAssetMeta) => void;
  onAssignSubject: (mediaId: string, subjectId: string | undefined, pinId?: string) => void;
  onSetAsAnchorView: (mediaId: string, subjectId: string) => void;
  onAddPin: (anchorViewId: string, pin: SurveyPin) => void;
  onDeletePin: (anchorViewId: string, pinId: string) => void;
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

const SurveyAnnotatorModal: React.FC<SurveyAnnotatorModalProps> = ({
  projectId,
  item,
  subjects,
  anchorView,
  onClose,
  onUpdateMedia,
  onAssignSubject,
  onSetAsAnchorView,
  onAddPin,
  onDeletePin,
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
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    let url: string | null = null;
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

  const getNormCoords = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const xNorm = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const yNorm = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { xNorm, yNorm };
  };

  const handleStageTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (item.kind !== 'photo') return;
    const pt = getNormCoords(e.clientX, e.clientY);
    if (!pt) return;

    if (mode === 'pin' && anchorView) {
      const nextNum = anchorView.pins.reduce((max, p) => Math.max(max, p.number), 0) + 1;
      onAddPin(anchorView.id, {
        id: createId('pin'),
        number: nextNum,
        xNorm: pt.xNorm,
        yNorm: pt.yNorm,
        tags: [],
        mediaIds: [],
      });
      return;
    }

    if (mode === 'dimension') {
      if (!draftStart || draftEnd) {
        setDraftStart(pt);
        setDraftEnd(null);
      } else {
        setDraftEnd(pt);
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
  };

  const handleSaveCaption = () => {
    const trimmed = caption.trim();
    if (trimmed !== (item.caption ?? '')) {
      onUpdateMedia({ ...item, caption: trimmed || undefined });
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

  return (
    <div className="m-survey-modal" role="dialog" aria-modal="true" aria-label="素材标注与编辑">
      <header className="m-survey-modal-header">
        <button type="button" className="m-btn m-btn-ghost" onClick={onClose}>
          <IconClose size={16} /> 关闭
        </button>
        <div className="m-survey-modal-title">
          {item.role === 'overview' ? '全景基准图' : item.kind === 'video' ? '视频' : '照片标注'}
        </div>
        <button
          type="button"
          className={`m-btn ${item.excluded ? 'm-btn-primary' : 'm-btn-ghost'}`}
          onClick={() => onUpdateMedia({ ...item, excluded: !item.excluded })}
        >
          {item.excluded ? '恢复' : '标为废片'}
        </button>
      </header>

      <div className="m-survey-modal-body">
        {/* 媒体展示与点击打点/拉线画布 */}
        <div className="m-survey-stage-wrap">
          {item.kind === 'photo' ? (
            <div ref={stageRef} className="m-survey-stage" onClick={handleStageTap}>
              {objectUrl ? (
                <img src={objectUrl} alt={item.caption ?? item.originalRelPath} className="m-survey-stage-img" />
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
                      stroke="rgba(15,23,42,0.9)"
                      strokeWidth="1.6"
                    />
                    <line
                      x1={d.p1.xNorm * 100}
                      y1={d.p1.yNorm * 100}
                      x2={d.p2.xNorm * 100}
                      y2={d.p2.yNorm * 100}
                      stroke={d.confidence === 'pending_scale_read' ? '#FF9F0A' : '#00E676'}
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
                    stroke="#38BDF8"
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
                <span
                  key={pin.id}
                  className={`m-survey-pin ${pin.tags.includes('risk') ? 'm-survey-pin-risk' : ''}`}
                  style={{ left: `${pin.xNorm * 100}%`, top: `${pin.yNorm * 100}%` }}
                >
                  #{pin.number}
                </span>
              ))}
            </div>
          ) : item.kind === 'video' ? (
            objectUrl ? (
              <video src={objectUrl} controls playsInline className="m-survey-video" />
            ) : (
              <div className="m-empty">正在加载视频…</div>
            )
          ) : (
            <div className="m-empty">音频素材</div>
          )}
        </div>

        {/* 照片模式切换栏 */}
        {item.kind === 'photo' && (
          <div className="m-survey-mode-bar">
            <button
              type="button"
              className={`m-chip ${mode === 'dimension' ? 'm-chip-active' : ''}`}
              onClick={() => {
                setMode('dimension');
                setDraftStart(null);
                setDraftEnd(null);
              }}
            >
              拉尺寸线（点起点→点终点）
            </button>
            {anchorView ? (
              <button
                type="button"
                className={`m-chip ${mode === 'pin' ? 'm-chip-active' : ''}`}
                onClick={() => setMode('pin')}
              >
                打图钉（点击底图落 #号）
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

        {/* 尺寸输入抽屉（原生 inputmode="decimal"，字号 >= 16px 防 iOS 缩放） */}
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
                <span>
                  <strong>#{p.number}</strong> {p.title || '未命名测点'}（{p.mediaIds.length} 条素材）
                </span>
                <button
                  type="button"
                  className="m-btn m-btn-ghost"
                  onClick={() => onDeletePin(anchorView.id, p.id)}
                >
                  移除
                </button>
              </div>
            ))}
          </section>
        )}

        {/* 归属对象、图钉、标签与备注 */}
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
            onBlur={handleSaveCaption}
          />
        </section>
      </div>
    </div>
  );
};

export default SurveyAnnotatorModal;
