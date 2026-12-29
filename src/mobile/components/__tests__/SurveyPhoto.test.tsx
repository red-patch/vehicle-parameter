import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SurveyAnnotatorModal from '../SurveyAnnotatorModal';
import { createEmptySurveyProject } from '../../survey/surveyStore';
import SurveyMediaInfo from '../SurveyMediaInfo';
import type { MediaAssetMeta } from '../../../utils/fieldSurvey';

vi.mock('../../survey/mediaVault', () => ({ readMediaBlob: async () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const photo: MediaAssetMeta = {
  id:'pic', kind:'photo', capturedAtMs:12000, tags:[], dimensions:[], orderIndex:1,
  contentFingerprint:'test', originalRelPath:'test.jpg', capturedTimeSource:'app_capture', role:'closeup',
};

it('图片默认看图，退出恢复打开前的滚动位置', () => {
  vi.stubGlobal('scrollY', 1234);
  vi.stubGlobal('scrollTo', vi.fn());
  const noop = vi.fn();
  const { unmount } = render(<SurveyAnnotatorModal projectId="test" project={createEmptySurveyProject()}
    item={photo}
    subjects={[]} onClose={noop} onAssignSubject={noop} onSetAsAnchorView={noop}
    onAddPin={noop} onUpdatePin={noop} onDeletePin={noop} onUpdateMedia={noop}
    onCaptureVideoFrame={noop} onAddVoiceNote={noop} onNotify={noop} />);
  vi.stubGlobal('scrollY', 0);
  const view = screen.getByRole('button', {name:/看图/});
  unmount();
  expect(window.scrollTo).toHaveBeenCalledWith(0, 1234);
  expect(view).toHaveClass('m-chip-active');
});

it('只展示本图短语音与对应时段的录音，不按同组推测', async () => {
  const project = createEmptySurveyProject();
  project.recordings.push({id:'r', originalRelPath:'r.m4a', startedAtMs:0, endedAtMs:20000, durationSec:20, timeSource:'manual'});
  const note: MediaAssetMeta = {...photo, id:'note', kind:'audio', role:'voice_note', voiceParentId:'pic'};
  project.media = {note, other:{...note,id:'other',voiceParentId:'other'}, legacy:{...note,id:'legacy',voiceParentId:undefined}};
  render(<SurveyMediaInfo project={project} item={{...photo, recordingAnchor:{recordingId:'r',offsetSec:12}}} onRecorded={vi.fn()} />);
  expect(screen.getAllByText(/^语音备注 ·/)).toHaveLength(1);
  expect(screen.getByText(/现场录音 · 从 .*12/)).toBeVisible();
  expect(await screen.findAllByText('本机没有这段录音')).toHaveLength(2);
});
