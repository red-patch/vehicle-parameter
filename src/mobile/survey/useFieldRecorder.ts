import { useCallback, useEffect, useRef, useState } from 'react';
import { formatTimeParts, type RecordingMark, type SurveyFindingTag } from '../../utils/fieldSurvey';
import { triggerHaptic } from './haptics';
import {
  assembleDraftBlob,
  clearDraft,
  listPendingDrafts,
  saveDraftChunk,
  saveDraftMeta,
  type RecordingDraftMeta,
} from './recordingDraftVault';
import { createId } from './surveyStore';

export type FieldRecorderStatus = 'idle' | 'starting' | 'recording' | 'paused' | 'saving';

export interface FinalizedDirectRecording {
  blob: Blob;
  startedAtMs: number;
  endedAtMs: number;
  durationSec: number;
  ext: string;
  title: string;
  marks: RecordingMark[];
  interruptedReason?: 'background_auto_saved' | 'crash_recovered';
}

export interface InterruptedNotice {
  recordingId: string;
  title: string;
  durationSec: number;
  reason: 'background_auto_saved' | 'crash_recovered';
}

interface UseFieldRecorderOptions {
  projectId: string | null;
  onFinalizeRecording: (payload: FinalizedDirectRecording) => Promise<string | null>;
  onNotify: (msg: string) => void;
}

const METER_BARS = 12;
const IDLE_LEVELS = Array.from({ length: METER_BARS }, () => 0.14);

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

function pickPreferredAudioMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return { mimeType: '', ext: 'm4a' };
  }
  const candidates = [
    { mimeType: 'audio/mp4', ext: 'm4a' },
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: '', ext: 'm4a' };
}

function buildDefaultRecordingTitle(startedAtMs: number): string {
  const parts = formatTimeParts(startedAtMs);
  return `现场直录 ${parts.hm}`;
}

export function useFieldRecorder({
  projectId,
  onFinalizeRecording,
  onNotify,
}: UseFieldRecorderOptions) {
  const [supported] = useState(
    () =>
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined',
  );
  const [status, setStatus] = useState<FieldRecorderStatus>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [levels, setLevels] = useState<number[]>(IDLE_LEVELS);
  const [marks, setMarks] = useState<RecordingMark[]>([]);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [interruptedNotice, setInterruptedNotice] = useState<InterruptedNotice | null>(null);
  const [draftState, setDraftState] = useState<{ projectId: string | null; draft: RecordingDraftMeta | null }>({
    projectId: null,
    draft: null,
  });

  const pendingDraft = draftState.projectId === projectId ? draftState.draft : null;

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const startingRef = useRef<boolean>(false);

  const sessionIdRef = useRef<string | null>(null);
  const startedAtMsRef = useRef<number>(0);
  const titleRef = useRef<string>('');
  const mimeRef = useRef<{ mimeType: string; ext: string }>({ mimeType: '', ext: 'm4a' });
  const chunksRef = useRef<Blob[]>([]);
  const chunkSeqRef = useRef<number>(0);
  const totalBytesRef = useRef<number>(0);
  const marksRef = useRef<RecordingMark[]>([]);
  const accumulatedMsRef = useRef<number>(0);
  const lastResumeMsRef = useRef<number>(0);
  const isPausedRef = useRef<boolean>(false);
  const finalizeReasonRef = useRef<'background_auto_saved' | undefined>(undefined);
  const finalizingRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);
  const projectIdRef = useRef<string | null>(projectId);
  const onFinalizeRef = useRef(onFinalizeRecording);
  const onNotifyRef = useRef(onNotify);

  const timerRef = useRef<number | null>(null);
  const meterTimerRef = useRef<number | null>(null);

  useEffect(() => {
    projectIdRef.current = projectId;
  }, [projectId]);

  useEffect(() => {
    onFinalizeRef.current = onFinalizeRecording;
  }, [onFinalizeRecording]);

  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  const computeElapsedMs = useCallback(() => {
    if (isPausedRef.current) return accumulatedMsRef.current;
    return accumulatedMsRef.current + Math.max(0, Date.now() - lastResumeMsRef.current);
  }, []);

  const persistDraftMetaNow = useCallback(() => {
    const sid = sessionIdRef.current;
    const pid = projectIdRef.current;
    if (!sid || !pid) return;
    void saveDraftMeta({
      sessionId: sid,
      projectId: pid,
      startedAtMs: startedAtMsRef.current,
      updatedAtMs: Date.now(),
      mimeType: mimeRef.current.mimeType,
      ext: mimeRef.current.ext,
      durationSec: Math.round((computeElapsedMs() / 1000) * 10) / 10,
      marks: marksRef.current,
      title: titleRef.current,
      chunkCount: chunkSeqRef.current,
      totalBytes: totalBytesRef.current,
    });
  }, [computeElapsedMs]);

  const releaseResources = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (meterTimerRef.current !== null) {
      window.clearInterval(meterTimerRef.current);
      meterTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
      audioSourceNodeRef.current = null;
      analyserRef.current = null;
    }
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
    }
    recorderRef.current = null;
    if (!unmountedRef.current) {
      setWakeLockActive(false);
      setLevels(IDLE_LEVELS);
    }
  }, []);

  const triggerStop = useCallback((reason?: 'background_auto_saved') => {
    const rec = recorderRef.current;
    if (!rec || rec.state === 'inactive' || finalizingRef.current) return;
    finalizingRef.current = true;
    finalizeReasonRef.current = reason;
    if (!unmountedRef.current) {
      setStatus('saving');
    }
    try {
      // 不再在 stop() 前调用 requestData()，避免 iOS Safari 生成残缺 MP4 分片
      rec.stop();
    } catch {
      releaseResources();
      finalizingRef.current = false;
      if (!unmountedRef.current) {
        setStatus('idle');
        setElapsedSec(0);
        setMarks([]);
      }
    }
  }, [releaseResources]);

  // 扫描当前项目是否存在上次意外中断未封口的录音草稿
  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    void listPendingDrafts(projectId).then((drafts) => {
      if (!alive) return;
      const latest = drafts.find((d) => d.sessionId !== sessionIdRef.current) ?? null;
      setDraftState({ projectId, draft: latest });
    });
    return () => {
      alive = false;
    };
  }, [projectId]);

  // 监听切后台 / 锁屏 / 关页事件，立即自动安全封口已录分片
  useEffect(() => {
    if (status !== 'recording' && status !== 'paused') return;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        triggerStop('background_auto_saved');
      }
    };
    const onPageHide = () => {
      triggerStop('background_auto_saved');
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [status, triggerStop]);

  // 卸载清理（避免 iPhone 顶部常亮麦克风红点）
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      try {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        // 忽略清理异常
      }
      startingRef.current = false;
      releaseResources();
    };
  }, [releaseResources]);

  const startRecording = useCallback(
    async (customTitle?: string) => {
      if (!projectIdRef.current) {
        onNotifyRef.current('请先进入一个调研项目');
        return;
      }
      if (typeof window !== 'undefined' && !window.isSecureContext) {
        onNotifyRef.current('当前为 HTTP 非加密连接，手机浏览器已禁用麦克风，请换 HTTPS 地址访问');
        return;
      }
      if (!supported) {
        onNotifyRef.current('当前浏览器不支持网页直录，请用系统语音备忘录后导入');
        return;
      }
      if (startingRef.current || status !== 'idle') return;
      startingRef.current = true;
      setStatus('starting');

      setInterruptedNotice(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (unmountedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          startingRef.current = false;
          return;
        }

        const chosen = pickPreferredAudioMime();
        mimeRef.current = chosen;
        const recorder = chosen.mimeType
          ? new MediaRecorder(stream, { mimeType: chosen.mimeType })
          : new MediaRecorder(stream);

        const sessionId = createId('rses');
        const startedAtMs = Date.now();
        sessionIdRef.current = sessionId;
        startedAtMsRef.current = startedAtMs;
        titleRef.current = customTitle?.trim() || buildDefaultRecordingTitle(startedAtMs);
        chunksRef.current = [];
        chunkSeqRef.current = 0;
        totalBytesRef.current = 0;
        marksRef.current = [];
        accumulatedMsRef.current = 0;
        lastResumeMsRef.current = startedAtMs;
        isPausedRef.current = false;
        finalizeReasonRef.current = undefined;
        finalizingRef.current = false;

        streamRef.current = stream;
        recorderRef.current = recorder;

        // 申请屏幕常亮（iOS 支持版本有效；失败静默降级）
        const navWl = navigator as unknown as NavigatorWithWakeLock;
        if (navWl.wakeLock?.request) {
          void navWl.wakeLock
            .request('screen')
            .then((sentinel) => {
              if (unmountedRef.current || !recorderRef.current) {
                void sentinel.release().catch(() => undefined);
                return;
              }
              wakeLockRef.current = sentinel;
              setWakeLockActive(true);
            })
            .catch(() => setWakeLockActive(false));
        }

        // Web Audio 实时电平采集
        try {
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            if (ctx.state === 'suspended') {
              void ctx.resume().catch(() => undefined);
            }
            const src = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 64;
            src.connect(analyser);
            audioCtxRef.current = ctx;
            audioSourceNodeRef.current = src;
            analyserRef.current = analyser;
            const buf = new Uint8Array(analyser.frequencyBinCount);

            meterTimerRef.current = window.setInterval(() => {
              if (isPausedRef.current || !analyserRef.current) {
                setLevels(IDLE_LEVELS);
                return;
              }
              analyserRef.current.getByteTimeDomainData(buf);
              let sumSq = 0;
              for (let i = 0; i < buf.length; i++) {
                const centered = (buf[i] - 128) / 128;
                sumSq += centered * centered;
              }
              const rms = Math.sqrt(sumSq / buf.length);
              const gain = Math.min(1, Math.max(0.14, rms * 3.8));
              setLevels((prev) => [...prev.slice(1), gain]);
            }, 75);
          }
        } catch {
          // AudioContext 不可用时不影响录音
        }

        // 监听麦克风轨被系统强制打断（来电 / 切系统相机）
        const audioTrack = stream.getAudioTracks()[0];
        if (audioTrack) {
          audioTrack.addEventListener('ended', () => {
            if (!finalizingRef.current) {
              triggerStop('background_auto_saved');
            }
          });
        }

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            const seq = chunkSeqRef.current;
            chunkSeqRef.current = seq + 1;
            totalBytesRef.current += ev.data.size;
            chunksRef.current.push(ev.data);
            void saveDraftChunk(sessionId, seq, ev.data);
            persistDraftMetaNow();
          }
        };

        recorder.onstop = async () => {
          const durationSec = Math.max(0.5, Math.round((computeElapsedMs() / 1000) * 10) / 10);
          const endedAtMs = Date.now();
          const finalMime = recorder.mimeType || chosen.mimeType || 'audio/mp4';
          const ext = finalMime.includes('webm') ? 'webm' : 'm4a';
          const blob = new Blob(chunksRef.current, { type: finalMime });
          const finalTitle = titleRef.current;
          const finalMarks = [...marksRef.current];
          const finalReason = finalizeReasonRef.current;
          const activeSessionId = sessionIdRef.current;

          releaseResources();
          sessionIdRef.current = null;
          finalizeReasonRef.current = undefined;
          // 返回相机的照片须等本段录音提交完成，再写入同一个项目。
          if (!unmountedRef.current) setStatus('saving');
          try {
            if (!activeSessionId || !blob.size) {
              if (activeSessionId) await clearDraft(activeSessionId);
              onNotifyRef.current('未收到录音数据，请重新录制');
              return;
            }
            const savedId = await onFinalizeRef.current({
              blob, startedAtMs, endedAtMs, durationSec, ext,
              title: finalTitle, marks: finalMarks, interruptedReason: finalReason,
            });
            if (!savedId) throw new Error('录音未入库');
            if (!unmountedRef.current && finalReason === 'background_auto_saved') {
              setInterruptedNotice({
                recordingId: savedId, title: finalTitle, durationSec, reason: 'background_auto_saved',
              });
            }
            await clearDraft(activeSessionId);
          } catch {
            onNotifyRef.current('录音保存遇到问题，请检查时间轴与本机空间');
          } finally {
            finalizingRef.current = false;
            if (!unmountedRef.current) {
              setStatus('idle');
              setElapsedSec(0);
              setMarks([]);
            }
          }
        };

        // iOS Safari audio/mp4 使用 timeslice 会产生残缺 fMP4 分片导致无法播放，MP4 走无分片整段封装
        const isMp4Container = !chosen.mimeType || chosen.mimeType.includes('mp4');
        if (isMp4Container) {
          recorder.start();
        } else {
          recorder.start(1000);
        }
        startingRef.current = false;
        setElapsedSec(0);
        setMarks([]);
        setStatus('recording');
        triggerHaptic('medium');

        timerRef.current = window.setInterval(() => {
          setElapsedSec(Math.floor(computeElapsedMs() / 1000));
        }, 250);
      } catch (err) {
        startingRef.current = false;
        releaseResources();
        setStatus('idle');
        onNotifyRef.current(
          err instanceof Error ? `无法开启麦克风：${err.message}` : '麦克风权限被拒绝',
        );
      }
    },
    [computeElapsedMs, persistDraftMetaNow, releaseResources, status, supported, triggerStop],
  );

  const togglePause = useCallback(() => {
    const rec = recorderRef.current;
    if (!rec) return;
    if (status === 'recording' && rec.state === 'recording' && typeof rec.pause === 'function') {
      accumulatedMsRef.current = computeElapsedMs();
      isPausedRef.current = true;
      rec.pause();
      setStatus('paused');
      triggerHaptic('light');
      persistDraftMetaNow();
    } else if (status === 'paused' && rec.state === 'paused' && typeof rec.resume === 'function') {
      lastResumeMsRef.current = Date.now();
      isPausedRef.current = false;
      rec.resume();
      setStatus('recording');
      triggerHaptic('light');
    }
  }, [computeElapsedMs, persistDraftMetaNow, status]);

  const stopRecording = useCallback(() => {
    triggerHaptic('light');
    triggerStop(undefined);
  }, [triggerStop]);

  const addMark = useCallback(
    (label: string, tag?: SurveyFindingTag) => {
      if (status !== 'recording' && status !== 'paused') return;
      const offsetSec = Math.max(0, Math.round((computeElapsedMs() / 1000) * 10) / 10);
      const mark: RecordingMark = {
        id: createId('mrk'),
        offsetSec,
        label: label.trim() || '重点',
        tag,
        createdAtMs: Date.now(),
      };
      marksRef.current = [...marksRef.current, mark];
      setMarks(marksRef.current);
      persistDraftMetaNow();
      triggerHaptic('light');
      onNotifyRef.current(`已打点 ${formatTimeParts(startedAtMsRef.current + offsetSec * 1000).hm} · ${mark.label}`);
    },
    [computeElapsedMs, persistDraftMetaNow, status],
  );

  const recoverPendingDraft = useCallback(async () => {
    if (!pendingDraft) return;
    const blob = await assembleDraftBlob(pendingDraft.sessionId, pendingDraft.mimeType);
    if (!blob || blob.size === 0) {
      await clearDraft(pendingDraft.sessionId);
      setDraftState({ projectId, draft: null });
      onNotifyRef.current('草稿分片为空，已自动清理');
      return;
    }
    const savedId = await onFinalizeRef.current({
      blob,
      startedAtMs: pendingDraft.startedAtMs,
      endedAtMs: pendingDraft.updatedAtMs,
      durationSec: Math.max(0.5, pendingDraft.durationSec),
      ext: pendingDraft.ext || 'm4a',
      title: pendingDraft.title || buildDefaultRecordingTitle(pendingDraft.startedAtMs),
      marks: pendingDraft.marks ?? [],
      interruptedReason: 'crash_recovered',
    });
    await clearDraft(pendingDraft.sessionId);
    setDraftState({ projectId, draft: null });
    if (savedId) {
      setInterruptedNotice({
        recordingId: savedId,
        title: pendingDraft.title,
        durationSec: Math.max(0.5, pendingDraft.durationSec),
        reason: 'crash_recovered',
      });
    }
  }, [pendingDraft, projectId]);

  const discardPendingDraft = useCallback(async () => {
    if (!pendingDraft) return;
    await clearDraft(pendingDraft.sessionId);
    setDraftState({ projectId, draft: null });
    onNotifyRef.current('已丢弃中断草稿');
  }, [pendingDraft, projectId]);

  const dismissInterruptedNotice = useCallback(() => {
    setInterruptedNotice(null);
  }, []);

  return {
    supported,
    status,
    elapsedSec,
    levels,
    marks,
    wakeLockActive,
    interruptedNotice,
    pendingDraft,
    startRecording,
    togglePause,
    stopRecording,
    addMark,
    recoverPendingDraft,
    discardPendingDraft,
    dismissInterruptedNotice,
  };
}
