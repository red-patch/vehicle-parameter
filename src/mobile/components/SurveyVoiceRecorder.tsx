import React, { useEffect, useRef, useState } from 'react';
import { triggerHaptic } from '../survey/haptics';

interface SurveyVoiceRecorderProps {
  onRecorded: (blob: Blob, durationSec: number, ext: string) => void | Promise<void>;
  onNotify?: (msg: string) => void;
  /** 录制状态外泄：宿主据此在切换素材前拦住会丢掉录音的操作 */
  onRecordingChange?: (recording: boolean) => void;
}

const MAX_DURATION_SEC = 60;

function pickPreferredMimeType(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return { mimeType: '', ext: 'm4a' };
  }
  const candidates: Array<{ mimeType: string; ext: string }> = [
    { mimeType: 'audio/mp4', ext: 'm4a' },
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: '', ext: 'm4a' };
}

/**
 * 工具内短语音备注录制器（1–60s）：
 * - 按 audio/mp4 → audio/webm;codecs=opus → audio/webm 协商兼容 iOS Safari 与 Chrome；
 * - 停止或卸载时严格释放所有 MediaStream tracks，避免 iPhone 顶部常亮麦克风红点。
 */
const SurveyVoiceRecorder: React.FC<SurveyVoiceRecorderProps> = ({
  onRecorded,
  onNotify,
  onRecordingChange,
}) => {
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [supported] = useState(
    () =>
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined',
  );

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const startMsRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const metaRef = useRef<{ mimeType: string; ext: string }>({ mimeType: '', ext: 'm4a' });
  const unmountedRef = useRef(false);
  const onRecordingChangeRef = useRef(onRecordingChange);
  useEffect(() => {
    onRecordingChangeRef.current = onRecordingChange;
  }, [onRecordingChange]);

  const releaseResources = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
  };

  useEffect(() => {
    onRecordingChangeRef.current?.(recording);
  }, [recording]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      // 卸载会强制停录并丢弃这段语音，宿主不该再以为「还在录」
      onRecordingChangeRef.current?.(false);
      try {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        // 忽略清理期异常
      }
      releaseResources();
    };
  }, []);

  const stopRecording = () => {
    const rec = recorderRef.current;
    if (!rec || rec.state === 'inactive') return;
    triggerHaptic('light');
    try {
      rec.stop();
    } catch {
      releaseResources();
      setRecording(false);
    }
  };

  const startRecording = async () => {
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      onNotify?.('当前为 HTTP 非加密连接，手机浏览器已禁用麦克风，请换 HTTPS 地址访问');
      return;
    }
    if (!supported) {
      onNotify?.('当前环境不支持网页录音，请使用系统键盘听写或语音备忘录导入');
      return;
    }
    if (recording) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (unmountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const chosen = pickPreferredMimeType();
      metaRef.current = chosen;
      const recorder = chosen.mimeType
        ? new MediaRecorder(stream, { mimeType: chosen.mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      streamRef.current = stream;
      recorderRef.current = recorder;
      startMsRef.current = Date.now();
      setElapsedSec(0);
      setRecording(true);
      triggerHaptic('medium');

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const durSec = Math.max(0.5, Math.round(((Date.now() - startMsRef.current) / 1000) * 10) / 10);
        const finalMime = recorder.mimeType || chosen.mimeType || 'audio/mp4';
        const ext = finalMime.includes('webm') ? 'webm' : 'm4a';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        releaseResources();
        if (!unmountedRef.current) {
          setRecording(false);
          setElapsedSec(0);
          if (blob.size > 0) {
            void onRecorded(blob, durSec, ext);
          }
        }
      };

      recorder.start();
      timerRef.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - startMsRef.current) / 1000);
        setElapsedSec(sec);
        if (sec >= MAX_DURATION_SEC) {
          stopRecording();
        }
      }, 250);
    } catch (err) {
      releaseResources();
      setRecording(false);
      onNotify?.(err instanceof Error ? `无法开启麦克风：${err.message}` : '麦克风权限被拒绝');
    }
  };

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <button
        type="button"
        className={`m-btn ${recording ? 'm-survey-rec-btn-active' : 'm-btn-soft'}`}
        onClick={() => (recording ? stopRecording() : void startRecording())}
        disabled={!supported}
      >
        {recording ? `停止录音 (${elapsedSec}s / ${MAX_DURATION_SEC}s)` : '录短语音备注'}
      </button>
      {!supported && (
        <span className="m-subtitle">当前浏览器不支持 MediaRecorder</span>
      )}
    </div>
  );
};

export default SurveyVoiceRecorder;
