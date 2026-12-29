import React from 'react';
import {
  formatDurationCompact,
  formatOffsetMMSS,
  type RecordingMark,
  type SurveyFindingTag,
} from '../../utils/fieldSurvey';
import type { RecordingDraftMeta } from '../survey/recordingDraftVault';
import type { FieldRecorderStatus, InterruptedNotice } from '../survey/useFieldRecorder';
import { IconBookmark, IconCamera, IconClose, IconFlag, IconMic, IconPause, IconPlay, IconStop } from './Icons';

interface SurveyLiveRecorderBarProps {
  status: FieldRecorderStatus;
  elapsedSec: number;
  levels: number[];
  marks: RecordingMark[];
  wakeLockActive: boolean;
  interruptedNotice: InterruptedNotice | null;
  pendingDraft: RecordingDraftMeta | null;
  onTogglePause: () => void;
  onStop: () => void;
  onAddMark: (label: string, tag?: SurveyFindingTag) => void;
  onSaveAndShoot: () => void;
  onViewRecording: (recordingId: string) => void;
  onDismissNotice: () => void;
  onRecoverDraft: () => void;
  onDiscardDraft: () => void;
}

const SurveyLiveRecorderBar: React.FC<SurveyLiveRecorderBarProps> = ({
  status,
  elapsedSec,
  levels,
  marks,
  wakeLockActive,
  interruptedNotice,
  pendingDraft,
  onTogglePause,
  onStop,
  onAddMark,
  onSaveAndShoot,
  onViewRecording,
  onDismissNotice,
  onRecoverDraft,
  onDiscardDraft,
}) => {
  if (status === 'recording' || status === 'paused' || status === 'saving') {
    const isPaused = status === 'paused';
    const isSaving = status === 'saving';
    const last = marks.at(-1);
    return (
      <section className="survey-dock survey-live" aria-label="现场录音控制" aria-busy={isSaving}>
        <div className="survey-live-info">
          <span className={`m-rec-live-dot ${isPaused || isSaving ? 'm-rec-live-dot-idle' : ''}`} />
          <strong role="status">{isSaving ? '保存中' : isPaused ? '已暂停' : '录音中'}</strong>
          <time>{formatOffsetMMSS(elapsedSec)}</time>
          <span className="m-rec-meter" aria-hidden="true">
            {levels.map((lv, i) => (
              <i key={i} style={{ height: `${Math.round(Math.min(1, Math.max(0.14, lv)) * 100)}%` }} />
            ))}
          </span>
          <span className="survey-live-note">
            {last ? `${marks.length}处 · ${last.label}` : wakeLockActive ? '屏幕常亮' : '请保持亮屏'}
          </span>
        </div>
        <button type="button" className="survey-shoot" disabled={isSaving} onClick={onSaveAndShoot}>
          <IconCamera size={18} /> 保存并拍照
        </button>
        <div className="survey-live-keys">
          <button type="button" disabled={isSaving} onClick={onTogglePause}>
            {isPaused ? <IconPlay size={20} /> : <IconPause size={20} />}
            {isPaused ? '继续' : '暂停'}
          </button>
          <button type="button" disabled={isSaving} onClick={() => onAddMark('重点', 'highlight')}>
            <IconBookmark size={19} />重点
          </button>
          <button type="button" disabled={isSaving} onClick={() => onAddMark('风险点', 'risk')}>
            <IconFlag size={19} />风险
          </button>
          <button type="button" disabled={isSaving} onClick={() => onAddMark('待确认', 'question')}>
            <span className="survey-question" aria-hidden="true">?</span>疑问
          </button>
          <button type="button" className="survey-stop" disabled={isSaving} onClick={onStop}>
            <IconStop size={19} />{isSaving ? '保存中' : '结束保存'}
          </button>
        </div>
      </section>
    );
  }

  if (interruptedNotice) {
    return (
      <section className="m-rec-bar m-rec-bar-notice" role="status">
        <div className="m-rec-notice-copy">
          <span className="m-survey-capture-icon m-survey-type-audio m-rec-notice-icon">
            <IconMic size={15} />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="m-rec-notice-title">
              {interruptedNotice.reason === 'background_auto_saved'
                ? '录音中断，已保存本段'
                : '已恢复上次中断的录音草稿'}
            </div>
            <div className="m-subtitle m-insp-mono">
              {interruptedNotice.title} · {formatDurationCompact(interruptedNotice.durationSec) || '1s'}
            </div>
          </div>
        </div>
        <div className="m-rec-controls">
          <button type="button" className="m-btn m-btn-sm" onClick={() => onViewRecording(interruptedNotice.recordingId)}>
            查看
          </button>
          <button
            type="button"
            className="m-tl-annot-btn"
            aria-label="关闭提示"
            onClick={onDismissNotice}
          >
            <IconClose size={13} />
          </button>
        </div>
      </section>
    );
  }

  if (pendingDraft) {
    return (
      <section id="survey-draft" className="m-rec-bar m-rec-bar-draft" role="alert">
        <div className="m-rec-notice-copy">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="m-rec-notice-title">上次录音尚未保存</div>
            <div className="m-subtitle m-insp-mono">
              {pendingDraft.title} · 约 {formatDurationCompact(pendingDraft.durationSec) || '1s'}
            </div>
          </div>
        </div>
        <div className="m-rec-controls">
          <button type="button" className="m-btn m-btn-sm m-btn-ghost" onClick={onDiscardDraft}>
            丢弃
          </button>
          <button type="button" className="m-btn m-btn-sm m-btn-primary" onClick={onRecoverDraft}>
            恢复录音
          </button>
        </div>
      </section>
    );
  }

  return null;
};

export default SurveyLiveRecorderBar;
