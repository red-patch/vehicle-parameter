import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { MediaAssetMeta, SurveyManifestV1 } from '../../../utils/fieldSurvey';
import SurveyQuickArrange from '../SurveyQuickArrange';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
function setup(kind: MediaAssetMeta['kind']) {
  vi.useFakeTimers();
  const item: MediaAssetMeta = {
    kind,
    id: 'a',
    originalRelPath: 'a',
    contentFingerprint: 'a',
    capturedAtMs: 1,
    capturedTimeSource: 'app_capture',
    tags: [],
    dimensions: [],
    role: 'unclassified',
    orderIndex: 0,
  };
  const project: SurveyManifestV1 = {
    id: 'p',
    title: '测试',
    schemaVersion: 1,
    createdAtMs: 1,
    updatedAtMs: 1,
    subjects: [],
    media: { a: item },
    recordings: [],
    inboxMediaIds: ['a'],
  };
  const discard = vi.fn(),
    open = vi.fn(),
    group = vi.fn();
  function Test() {
    const pane = useRef<HTMLDivElement>(null);
    return (
      <div ref={pane}>
        <button data-survey-media="a" onClick={open}>
          素材
        </button>
        <SurveyQuickArrange
          pane={pane}
          orderedIds={['a']}
          project={project}
          thumbs={{}}
          anchors={new Set()}
          onBatchExclude={discard}
          onBatchAssign={vi.fn()}
          onNewGroup={group}
          onReorder={vi.fn()}
          select={vi.fn()}
        />
      </div>
    );
  }
  render(<Test />);
  const tile = screen.getByText('素材');
  const pointer = (type: string, y = 50) =>
    fireEvent(
      tile,
      Object.assign(new MouseEvent(type, { bubbles: true, clientY: y }), { isPrimary: true }),
    );
  pointer('pointerdown');
  return { tile, pointer, discard, open, group };
}
it.each(['photo', 'video', 'audio'] as const)('%s 长按可直接归组或移到废片，松手不误开', (kind) => {
  const { tile, pointer, discard, open, group } = setup(kind);
  act(() => vi.advanceTimersByTime(450));
  pointer('pointerup');
  fireEvent.click(tile, { detail: 1 });
  expect(open).not.toHaveBeenCalled();
  expect(group).not.toHaveBeenCalled();
  expect(discard).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('移到废片'));
  expect(discard).toHaveBeenCalledWith(['a'], true);
  pointer('pointerdown');
  act(() => vi.advanceTimersByTime(450));
  pointer('pointerup');
  fireEvent.click(screen.getByText('新建分组'));
  expect(group).toHaveBeenCalledWith(['a']);
});
it('正常滑动取消长按', () => {
  const { pointer } = setup('photo');
  pointer('pointermove', 80);
  act(() => vi.advanceTimersByTime(450));
  expect(screen.queryByLabelText('快速整理')).toBeNull();
});
