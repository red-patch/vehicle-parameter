import { createEmptySurveyProject } from '../../survey/surveyStore';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildNavSequence, type MediaAssetMeta } from '../../../utils/fieldSurvey';
import SurveyAnnotatorModal from '../SurveyAnnotatorModal';

// 语音备注录制器依赖 MediaRecorder / getUserMedia，jsdom 里不可用；
// 用一个能主动上报「正在录制」的替身验证弹窗的切换拦截。
vi.mock('../SurveyVoiceRecorder', () => ({
  default: ({ onRecordingChange }: { onRecordingChange?: (recording: boolean) => void }) => (
    <button type="button" onClick={() => onRecordingChange?.(true)}>
      模拟开始录音
    </button>
  ),
}));

beforeAll(() => {
  // jsdom 没实现 pointer capture，弹窗在 pointerdown 里会调用它
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
});

function media(id: string, orderIndex: number, capturedAtMs: number): MediaAssetMeta {
  return {
    id,
    kind: 'photo',
    contentFingerprint: id,
    originalRelPath: `${id}.jpg`,
    capturedAtMs,
    capturedTimeSource: 'exif',
    role: 'unclassified',
    tags: [],
    dimensions: [],
    orderIndex,
  };
}

const ITEMS = [
  media('a', 0, Date.UTC(2026, 11, 26, 8, 0)),
  media('b', 1, Date.UTC(2026, 11, 26, 8, 30)),
  media('c', 2, Date.UTC(2026, 11, 27, 9, 0)),
];

function setup(currentId: string) {
  const onNavigate = vi.fn();
  const onUpdateMedia = vi.fn();
  const onNotify = vi.fn();
  const current = ITEMS.find((m) => m.id === currentId)!;
  render(
    <SurveyAnnotatorModal
      projectId="p1" project={createEmptySurveyProject()}
      item={current}
      subjects={[]}
      navItems={buildNavSequence(ITEMS, currentId, 0)}
      onNavigate={onNavigate}
      onClose={vi.fn()}
      onUpdateMedia={onUpdateMedia}
      onAssignSubject={vi.fn()}
      onSetAsAnchorView={vi.fn()}
      onAddPin={vi.fn()}
      onUpdatePin={vi.fn()}
      onDeletePin={vi.fn()}
      onCaptureVideoFrame={vi.fn()}
      onAddVoiceNote={vi.fn()}
      onNotify={onNotify}
    />,
  );
  return { onNavigate, onUpdateMedia, onNotify };
}

/** jsdom 没有 PointerEvent：用带坐标的 MouseEvent 派发同名事件，弹窗只读 clientX/clientY/pointerId */
function drag(stage: Element, pointerId: number, fromY: number, toY: number) {
  const dispatch = (type: string, y: number) => {
    const ev = Object.assign(new MouseEvent(type, { bubbles: true, clientX: 100, clientY: y }), {
      pointerId,
      isPrimary: true,
    });
    act(() => {
      stage.dispatchEvent(ev);
    });
  };
  dispatch('pointerdown', fromY);
  dispatch('pointermove', toY);
  dispatch('pointerup', toY);
}

describe('SurveyAnnotatorModal 大图切换', () => {
  it('指示条显示当前位置与总数', () => {
    setup('b');
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
  });

  it('点「下一条」切换下一条素材', () => {
    const { onNavigate } = setup('b');
    fireEvent.click(screen.getByLabelText('下一条'));
    expect(onNavigate).toHaveBeenCalledWith('c');
  });

  it('点「上一条」切换上一条素材', () => {
    const { onNavigate } = setup('b');
    fireEvent.click(screen.getByLabelText('上一条'));
    expect(onNavigate).toHaveBeenCalledWith('a');
  });

  it('第一条时「上一条」禁用，最后一条时「下一条」禁用', () => {
    setup('a');
    expect(screen.getByLabelText('上一条')).toBeDisabled();
    expect(screen.getByLabelText('下一条')).not.toBeDisabled();
    cleanup();

    setup('c');
    expect(screen.getByLabelText('下一条')).toBeDisabled();
    expect(screen.getByLabelText('上一条')).not.toBeDisabled();
  });

  it('切换前先把文字备注落盘', () => {
    const { onNavigate, onUpdateMedia } = setup('b');
    fireEvent.change(screen.getByPlaceholderText('简短备注（自动参与命名与 INDEX.md）'), {
      target: { value: '  门框净宽  ' },
    });
    fireEvent.click(screen.getByLabelText('下一条'));

    expect(onUpdateMedia).toHaveBeenCalledTimes(1);
    expect(onUpdateMedia.mock.calls[0][0]).toMatchObject({ id: 'b', caption: '门框净宽' });
    expect(onNavigate).toHaveBeenCalledWith('c');
  });

  it('语音备注录制中阻止切换并提示', () => {
    const { onNavigate, onNotify } = setup('b');
    fireEvent.click(screen.getByText('模拟开始录音'));
    fireEvent.click(screen.getByLabelText('下一条'));

    expect(onNavigate).not.toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith('请先停止语音备注');
  });

  it('看图模式下上滑超过阈值切到下一条', () => {
    const { onNavigate } = setup('b');
    fireEvent.click(screen.getByText(/看图缩放/));
    drag(document.querySelector('.m-survey-stage')!, 1, 400, 320);
    expect(onNavigate).toHaveBeenCalledWith('c');
  });

  it('看图模式下下滑超过阈值切到上一条', () => {
    const { onNavigate } = setup('b');
    fireEvent.click(screen.getByText(/看图缩放/));
    drag(document.querySelector('.m-survey-stage')!, 2, 300, 400);
    expect(onNavigate).toHaveBeenCalledWith('a');
  });

  it('滑动距离不到阈值不切换', () => {
    const { onNavigate } = setup('b');
    fireEvent.click(screen.getByText(/看图缩放/));
    drag(document.querySelector('.m-survey-stage')!, 5, 400, 370);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('最后一条继续上滑只回弹，不切换也不关闭', () => {
    const onClose = vi.fn();
    const onNavigate = vi.fn();
    render(
      <SurveyAnnotatorModal
        projectId="p1" project={createEmptySurveyProject()}
        item={ITEMS[2]}
        subjects={[]}
        navItems={buildNavSequence(ITEMS, 'c', 0)}
        onNavigate={onNavigate}
        onClose={onClose}
        onUpdateMedia={vi.fn()}
        onAssignSubject={vi.fn()}
        onSetAsAnchorView={vi.fn()}
        onAddPin={vi.fn()}
        onUpdatePin={vi.fn()}
        onDeletePin={vi.fn()}
        onCaptureVideoFrame={vi.fn()}
        onAddVoiceNote={vi.fn()}
        onNotify={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByText(/看图缩放/));
    const stage = document.querySelector('.m-survey-stage')!;

    drag(stage, 3, 400, 250);

    expect(onNavigate).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('标尺寸模式下的拖动不触发切换', () => {
    const { onNavigate } = setup('b');
    fireEvent.click(screen.getByText('标尺寸'));
    const stage = document.querySelector('.m-survey-stage')!;

    drag(stage, 4, 400, 200);

    expect(onNavigate).not.toHaveBeenCalled();
  });
});
