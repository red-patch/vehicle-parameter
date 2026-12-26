import React, { useEffect, useRef, useState } from 'react';
import { IconCamera, IconMic, IconPhoto, IconPlus, IconUpload, IconVideo } from './Icons';

interface SurveyCaptureMenuProps {
  onCapturePhoto: () => void;
  onCaptureVideo: () => void;
  onStartRecording: () => void;
  onImportGallery: () => void;
  onImportAudio: () => void;
}

const SurveyCaptureMenu: React.FC<SurveyCaptureMenuProps> = ({
  onCapturePhoto,
  onCaptureVideo,
  onStartRecording,
  onImportGallery,
  onImportAudio,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const runAction = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={wrapRef} className="m-survey-capture-wrap">
      <button
        type="button"
        className="m-btn m-btn-primary m-survey-capture-trigger"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <IconPlus size={14} />
        <span>采集</span>
      </button>

      {open && (
        <div className="m-survey-capture-popover" role="menu" aria-label="新增调研素材">
          <div className="m-survey-capture-grid">
            <button
              type="button"
              role="menuitem"
              className="m-survey-capture-tile"
              onClick={() => runAction(onCapturePhoto)}
            >
              <span className="m-survey-capture-icon m-survey-type-photo">
                <IconCamera size={17} />
              </span>
              <span className="m-survey-capture-label">拍照片</span>
              <span className="m-survey-capture-hint">直拍入轴</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="m-survey-capture-tile"
              onClick={() => runAction(onCaptureVideo)}
            >
              <span className="m-survey-capture-icon m-survey-type-video">
                <IconVideo size={17} />
              </span>
              <span className="m-survey-capture-label">拍视频</span>
              <span className="m-survey-capture-hint">实拍录像</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="m-survey-capture-tile"
              onClick={() => runAction(onStartRecording)}
            >
              <span className="m-survey-capture-icon m-survey-type-audio">
                <IconMic size={17} />
              </span>
              <span className="m-survey-capture-label">现场直录</span>
              <span className="m-survey-capture-hint">防丢存盘·打点</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="m-survey-capture-tile"
              onClick={() => runAction(onImportGallery)}
            >
              <span className="m-survey-capture-icon m-survey-type-photo">
                <IconPhoto size={17} />
              </span>
              <span className="m-survey-capture-label">相册导入</span>
              <span className="m-survey-capture-hint">多选回溯</span>
            </button>
          </div>

          <button
            type="button"
            role="menuitem"
            className="m-survey-capture-ext-row"
            onClick={() => runAction(onImportAudio)}
          >
            <span className="m-survey-capture-ext-icon m-survey-type-audio">
              <IconUpload size={14} />
            </span>
            <span className="m-survey-capture-ext-copy">
              <span className="m-survey-capture-ext-title">导入外部长录音</span>
              <span className="m-survey-capture-hint">锁屏/边拍边录推荐用系统语音备忘录</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
};

export default SurveyCaptureMenu;
