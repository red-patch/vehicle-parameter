import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useFieldRecorder } from '../../survey/useFieldRecorder';
import SurveyCaptureMenu from '../SurveyCaptureMenu';

vi.mock('../../survey/recordingDraftVault', () => ({
  listPendingDrafts: async () => [], clearDraft: vi.fn(), saveDraftChunk: vi.fn(), saveDraftMeta: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('五个采集动作独立直达，等待麦克风权限期间禁止重复触发', () => {
  const props = {
    onStartRecording: vi.fn(), onCapturePhoto: vi.fn(), onCaptureVideo: vi.fn(),
    onImportGallery: vi.fn(), onImportAudio: vi.fn(), hasDraft: false, resume: false,
  };
  const { rerender } = render(<SurveyCaptureMenu {...props} busy={false} starting={false} />);
  for (const [name, action] of [
    ['开始现场录音', props.onStartRecording], ['拍照', props.onCapturePhoto],
    ['拍摄视频', props.onCaptureVideo], ['从相册导入照片或视频', props.onImportGallery],
    ['导入录音', props.onImportAudio],
  ] as const) {
    fireEvent.click(screen.getByRole('button', { name }));
    expect(action).toHaveBeenCalledTimes(1);
  }
  rerender(<SurveyCaptureMenu {...props} busy starting />);
  for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
});

it('录音入库前保持保存状态，避免相机返回时用旧项目写入照片', async () => {
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) },
  });
  vi.stubGlobal('MediaRecorder', class {
    state = 'inactive';
    ondataavailable?: (e: { data: Blob }) => void;
    onstop?: () => void;
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob(['audio']) });
      this.onstop?.();
    }
  });
  let finish!: (id: string) => void;
  const saved = new Promise<string>((resolve) => { finish = resolve; });
  const options = { projectId: 'p', onFinalizeRecording: () => saved, onNotify: vi.fn() };
  const { result } = renderHook(() => useFieldRecorder(options));
  await act(async () => { await result.current.startRecording(); });
  expect(result.current.status).toBe('recording');
  act(() => result.current.stopRecording());
  expect(result.current.status).toBe('saving');
  await act(async () => { finish('recording-id'); await saved; });
  expect(result.current.status).toBe('idle');
});
