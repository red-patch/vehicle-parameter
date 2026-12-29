import { useEffect, useState, type ComponentProps } from 'react';
import { formatOffsetMMSS, formatTimeParts, type MediaAssetMeta, type SurveyManifestV1 } from '../../utils/fieldSurvey';
import { readMediaBlob } from '../survey/mediaVault';
import SurveyVoiceRecorder from './SurveyVoiceRecorder';

function AudioClip({ projectId, clip, offset = 0, label }: {
  projectId: string;
  clip: { id: string; originalRelPath: string };
  offset?: number;
  label: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let disposed = false;
    let src: string | undefined;
    void readMediaBlob(projectId, clip.id, { hintPath: clip.originalRelPath, kindHint: 'audio' })
      .then(blob => {
        if (disposed) return;
        if (blob) src = URL.createObjectURL(blob);
        setUrl(src ?? '');
      }).catch(() => { if (!disposed) setUrl(''); });
    return () => {
      disposed = true;
      if (src) URL.revokeObjectURL(src);
    };
  }, [projectId, clip.id, clip.originalRelPath]);
  return <div className="survey-clip">
    <span>{label}</span>
    {url ? <audio controls preload="metadata" aria-label={label} src={url}
      onLoadedMetadata={event => { if (offset > 0) event.currentTarget.currentTime = offset; }}
    /> : <span className="m-subtitle">{url === null ? '正在加载…' : '本机没有这段录音'}</span>}
  </div>;
}

type Props = ComponentProps<typeof SurveyVoiceRecorder> & {
  project: SurveyManifestV1;
  item: MediaAssetMeta;
  recordingActive?: boolean;
};

export default function SurveyMediaInfo({ project, item, recordingActive, ...recorder }: Props) {
  const anchor = item.recordingAnchor;
  const track = project.recordings.find(r => r.id === anchor?.recordingId);
  const notes = Object.values(project.media).filter(m =>
    m.kind === 'audio' && m.voiceParentId === item.id && !m.excluded);
  return <section className="m-card survey-media-info" aria-label="素材信息"
    onPlayCapture={e => {
      e.currentTarget.querySelectorAll('audio').forEach(audio => {
        if (audio !== e.target) audio.pause();
      });
    }}>
    <div className="survey-info-head">
      <div><strong>{item.kind === 'photo' ? '照片信息' : '视频信息'}</strong>
        <div className="m-subtitle">{new Date(item.capturedAtMs).toLocaleDateString('zh-CN')} · {formatTimeParts(item.capturedAtMs).full}</div>
      </div>
      {!recordingActive && <SurveyVoiceRecorder {...recorder} />}
    </div>
    {recordingActive ? <span className="m-subtitle">结束现场录音后可回听或添加语音备注</span> : <>
      {anchor && track && <AudioClip key={track.id} projectId={project.id} clip={track}
        offset={anchor.offsetSec} label={'现场录音 · 从 ' + formatOffsetMMSS(anchor.offsetSec) + ' 播放'} />}
      {notes.map(note => <AudioClip key={note.id} projectId={project.id} clip={note}
        label={'语音备注 · ' + formatTimeParts(note.capturedAtMs).full} />)}
    </>}
  </section>;
}
