import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { MediaAssetMeta } from '../../../utils/fieldSurvey';
import { createEmptySurveyProject } from '../../survey/surveyStore';
import SurveyTimelineTab from '../SurveyTimelineTab';

vi.mock('../../survey/mediaVault', () => ({ readMediaBlob: async () => null }));
afterEach(cleanup);

const project = createEmptySurveyProject();
const media = [[25, 8], [25, 15], [26, 10], [25, 17], [27, 9]].map(([day, hour], i): MediaAssetMeta => ({
  id: String(i), kind: 'photo', capturedAtMs: +new Date(2026, 11, day, hour), orderIndex: i,
  capturedTimeSource: i === 4 ? 'file_mtime' : 'exif', contentFingerprint: String(i),
  originalRelPath: i + '.jpg', tags: [], dimensions: [], role: 'closeup',
}));
project.media = Object.fromEntries(media.map((m) => [m.id, m]));
const start = +new Date(2026, 11, 25, 12);
project.recordings = [{
  id: 'rec', startedAtMs: start, endedAtMs: start + 10000, originalRelPath: 'rec.m4a',
  durationSec: 10, timeSource: 'app_capture',
}];
const noop = vi.fn();
function Timeline() {
  const [matrix, setMatrix] = useState(true);
  return <SurveyTimelineTab matrix={matrix} onMatrix={setMatrix} project={project}
    orderedMedia={media} thumbs={{}} breaks={[]} timestampedPhotos={[]} selectedKey={null}
    recordingActive={false} isWideLayout={false} onSelectEntry={noop} onOpenMedia={noop}
    onSplitFromIndex={noop} onReorder={noop} onNewGroup={noop} onBatchAssign={noop}
    onBatchExclude={noop} onCalibrateRecording={noop} />;
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const ids = () => Array.from(document.querySelectorAll<HTMLElement>('[data-survey-media]'), (el) => el.dataset.surveyMedia);

it('一次折叠同一天的多个时段和录音，切换列表保留状态，展开保持日内顺序', () => {
  render(<Timeline />);
  expect(ids()).toEqual(['0', '1', '3', '2', '4']);
  expect(document.querySelector('[data-survey-recording]')).toBeTruthy();
  click('2026-12-25 4 项');
  expect(document.querySelector('[data-survey-recording]')).toBeNull();
  expect(ids()).toEqual(['2', '4']);
  click('显示设置');
  click('列表');
  expect(ids()).toEqual(['2', '4']);
  click('2026-12-25 4 项');
  expect(ids()).toEqual(['0', '1', '3', '2', '4']);
});

it('全部收起后可独立查看未知时间，排序沿用原序并在完成后恢复折叠', () => {
  render(<Timeline />);
  click('全部收起');
  expect(ids()).toEqual([]);
  click('时间未知 1 项');
  expect(ids()).toEqual(['4']);
  click('排序');
  expect(ids()).toEqual(['0', '1', '2', '3', '4']);
  click('完成');
  expect(ids()).toEqual(['4']);
  click('全部收起');
  click('全部展开');
  expect(ids()).toHaveLength(5);
});
