import { scrollPanelTo } from '../localScroll';
import { IconCamera, IconMic, IconPhoto, IconUpload, IconVideo } from './Icons';
import './surveyCapture.css';

interface SurveyCaptureMenuProps {
  onCapturePhoto: () => void;
  onCaptureVideo: () => void;
  onStartRecording: () => void;
  onImportGallery: () => void;
  onImportAudio: () => void;
  busy: boolean;
  starting: boolean;
  hasDraft: boolean;
  resume: boolean;
}

export default function SurveyCaptureMenu({
  onCapturePhoto, onCaptureVideo, onStartRecording, onImportGallery, onImportAudio,
  busy, starting, hasDraft, resume,
}: SurveyCaptureMenuProps) {
  return (
    <section className="survey-dock survey-capture" aria-label="现场采集" aria-busy={busy}>
      <button type="button" className="survey-record" disabled={busy}
        aria-label={hasDraft ? '查看未保存录音' : resume ? '续录下一段' : '开始现场录音'}
        onClick={hasDraft ? () => scrollPanelTo(document.getElementById('survey-draft')) : onStartRecording}>
        <IconMic size={24} />
        <span>{starting ? '准备中' : hasDraft ? '草稿' : resume ? '续录' : '录音'}</span>
      </button>
      <button type="button" disabled={busy} onClick={onImportAudio} aria-label="导入录音">
        <IconUpload size={21} />
        <span><span className="survey-long-label">导入</span>音频</span>
      </button>
      <button type="button" disabled={busy} onClick={onImportGallery} aria-label="从相册导入照片或视频">
        <IconPhoto size={22} />
        <span>相册<span className="survey-long-label">导入</span></span>
      </button>
      <button type="button" disabled={busy} onClick={onCaptureVideo} aria-label="拍摄视频">
        <IconVideo size={22} />
        <span><span className="survey-long-label">拍</span>视频</span>
      </button>
      <button type="button" className="survey-camera" disabled={busy} onClick={onCapturePhoto}>
        <IconCamera size={24} />
        <span>拍照</span>
      </button>
    </section>
  );
}
