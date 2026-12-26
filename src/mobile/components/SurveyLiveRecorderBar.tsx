import React from 'react';
import {
  formatDurationCompact,
  formatOffsetMMSS,
  type RecordingMark,
  type SurveyFindingTag,
} from '../../utils/fieldSurvey';
import type { RecordingDraftMeta } from '../survey/recordingDraftVault';
import type { FieldRecorderStatus, InterruptedNotice } from '../survey/useFieldRecorder';
import { IconBookmark, IconClose, IconFlag, IconLock, IconMic, IconPause, IconPlay, IconStop } from './Icons';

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
  onContinueRecording: () => void;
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
  onContinueRecording,
  onViewRecording,
  onDismissNotice,
  onRecoverDraft,
  onDiscardDraft,
}) => {
  if (status === 'recording' || status === 'paused' || status === 'saving') {
    const isPaused = status === 'paused';
    const isSaving = status === 'saving';
    const recentMarks = marks.slice(-4);

    return (
      <section className="m-rec-bar m-rec-bar-live" role="region" aria-label="实时现场录音">
        <div className="m-rec-bar-top">
          <div className="m-rec-status-group">
            <span className={`m-rec-live-dot ${isPaused || isSaving ? 'm-rec-live-dot-idle' : ''}`} />
            <span className="m-rec-status-label">
              {isSaving ? '正在封口保存…' : isPaused ? '已暂停' : '正在直录'}
            </span>
            <span className="m-rec-timer m-insp-mono">{formatOffsetMMSS(elapsedSec)}</span>
            <span className="m-rec-meter" aria-hidden="true">
              {levels.map((lv, i) => (
                <i
                  key={i}
                  style={{ height: `${Math.round(Math.min(1, Math.max(0.14, lv)) * 100)}%` }}
                />
              ))}
            </span>
            <span className="m-survey-badge m-rec-wake-badge">
              {wakeLockActive ? '防息屏' : '请保持亮屏'}
            </span>
          </div>

          <div className="m-rec-controls">
            <button
              type="button"
              className="m-btn m-btn-sm"
              disabled={isSaving}
              onClick={onTogglePause}
            >
              {isPaused ? <IconPlay size={12} /> : <IconPause size={12} />}
              <span>{isPaused ? '继续' : '暂停'}</span>
            </button>
            <button
              type="button"
              className="m-btn m-btn-sm m-survey-rec-btn-active"
              disabled={isSaving}
              onClick={onStop}
            >
              <IconStop size={12} />
              <span>停止保存</span>
            </button>
          </div>
        </div>

        <div className="m-rec-marks-row">
          <button
            type="button"
            className="m-chip m-insp-chip-sm m-rec-mark-btn"
            disabled={isSaving}
            onClick={() => onAddMark('重点', 'highlight')}
          >
            <IconBookmark size={11} />
            <span>标重点</span>
          </button>
          <button
            type="button"
            className="m-chip m-insp-chip-sm m-rec-mark-btn"
            disabled={isSaving}
            onClick={() => onAddMark('风险点', 'risk')}
          >
            <IconFlag size={11} />
            <span>标风险</span>
          </button>
          <button
            type="button"
            className="m-chip m-insp-chip-sm m-rec-mark-btn"
            disabled={isSaving}
            onClick={() => onAddMark('待确认', 'question')}
          >
            <span>标疑问</span>
          </button>

          {recentMarks.length > 0 && (
            <div className="m-rec-marks-trail">
              {marks.length > 4 && (
                <span className="m-subtitle m-insp-mono">+{marks.length - 4}</span>
              )}
              {recentMarks.map((m) => (
                <span
                  key={m.id}
                  className={`m-survey-badge ${
                    m.tag === 'risk'
                      ? 'm-survey-badge-risk'
                      : m.tag === 'highlight'
                        ? 'm-survey-badge-ok'
                        : ''
                  }`}
                >
                  <span className="m-insp-mono">{formatOffsetMMSS(m.offsetSec)}</span>
                  <span style={{ marginLeft: 3 }}>{m.label}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="m-rec-tip-line">
          <IconLock size={11} />
          <span>每秒防丢存盘，锁屏或切后台会自动封口保存已录段落；如需息屏长录请用系统语音备忘录后导入</span>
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
                ? '切后台/锁屏已自动安全封口保存'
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
          <button type="button" className="m-btn m-btn-sm m-btn-primary" onClick={onContinueRecording}>
            续录下一段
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
      <section className="m-rec-bar m-rec-bar-draft" role="alert">
        <div className="m-rec-notice-copy">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="m-rec-notice-title">检测到未封口的录音草稿</div>
            <div className="m-subtitle m-insp-mono">
              {pendingDraft.title} · 约 {formatDurationCompact(pendingDraft.durationSec) || '1s'} · {pendingDraft.chunkCount} 片完整
            </div>
          </div>
        </div>
        <div className="m-rec-controls">
          <button type="button" className="m-btn m-btn-sm m-btn-ghost" onClick={onDiscardDraft}>
            丢弃
          </button>
          <button type="button" className="m-btn m-btn-sm m-btn-primary" onClick={onRecoverDraft}>
            一键恢复入轴
          </button>
        </div>
      </section>
    );
  }

  return null;
};

export default SurveyLiveRecorderBar;
