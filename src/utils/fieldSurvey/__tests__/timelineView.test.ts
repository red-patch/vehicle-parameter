import { describe, expect, it } from 'vitest';
import { generateIndexMarkdown } from '../indexMarkdown';
import {
  buildMediaDisplayTitle,
  buildUnifiedTimeline,
  formatDurationCompact,
  formatTimeParts,
} from '../timelineView';
import type { MediaAssetMeta, RecordingTrackMeta, SurveyManifestV1 } from '../types';

const UTC8 = 480;

function makeMedia(partial: Partial<MediaAssetMeta> & { id: string; capturedAtMs: number }): MediaAssetMeta {
  return {
    kind: 'photo',
    contentFingerprint: `fp_${partial.id}`,
    originalRelPath: `IMG_${partial.id}.jpeg`,
    capturedTimeSource: 'exif',
    role: 'unclassified',
    tags: [],
    dimensions: [],
    orderIndex: 0,
    ...partial,
  };
}

function makeRec(partial: Partial<RecordingTrackMeta> & { id: string; startedAtMs: number; endedAtMs: number }): RecordingTrackMeta {
  return {
    originalRelPath: `${partial.id}.m4a`,
    durationSec: Math.round((partial.endedAtMs - partial.startedAtMs) / 1000),
    timeSource: 'quicktime',
    ...partial,
  };
}

describe('timelineView', () => {
  it('detects cross-midnight day boundaries and formats time parts in UTC+8', () => {
    const t1 = Date.parse('2026-12-21T15:58:04.000Z'); // 23:58:04 +08
    const t2 = Date.parse('2026-12-21T16:09:04.000Z'); // 00:09:04 +08 (next day)

    expect(formatTimeParts(t1, UTC8)).toEqual({ hm: '23:58', sec: ':04', full: '23:58:04' });
    expect(formatTimeParts(t2, UTC8)).toEqual({ hm: '00:09', sec: ':04', full: '00:09:04' });

    const { entries } = buildUnifiedTimeline(
      [makeMedia({ id: '4349', capturedAtMs: t1, orderIndex: 0 }), makeMedia({ id: '4350', capturedAtMs: t2, orderIndex: 1 })],
      [],
      'all',
      'all',
      UTC8,
    );

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ dayKey: '2026-12-21', isDayStart: true });
    expect(entries[1]).toMatchObject({ dayKey: '2026-12-22', isDayStart: true });
  });

  it('interleaves external recordings chronologically and computes linkedPhotoCount', () => {
    const recStart = Date.parse('2026-12-21T15:55:00.000Z');
    const p1 = Date.parse('2026-12-21T15:58:04.000Z');
    const v1 = Date.parse('2026-12-21T16:10:12.000Z');
    const voice = Date.parse('2026-12-21T16:12:30.000Z');

    const media = [
      makeMedia({
        id: 'p1',
        capturedAtMs: p1,
        orderIndex: 0,
        recordingAnchor: { recordingId: 'rec1', offsetSec: 184 },
      }),
      makeMedia({
        id: 'v1',
        kind: 'video',
        durationSec: 24,
        capturedAtMs: v1,
        orderIndex: 1,
        subjectId: 'sub1',
        tags: ['risk'],
        recordingAnchor: { recordingId: 'rec1', offsetSec: 912 },
      }),
      makeMedia({
        id: 'voc1',
        kind: 'audio',
        role: 'voice_note',
        durationSec: 18,
        capturedAtMs: voice,
        orderIndex: 2,
      }),
    ];
    const recs = [makeRec({ id: 'rec1', startedAtMs: recStart, endedAtMs: recStart + 1800_000 })];

    const all = buildUnifiedTimeline(media, recs, 'all', 'all', UTC8);
    expect(all.counts).toEqual({ all: 4, photo: 1, video: 1, audio: 2, inbox: 2, risk: 1 });
    expect(all.entries.map((e) => e.key)).toEqual(['rec:rec1', 'media:p1', 'media:v1', 'media:voc1']);
    expect(all.entries[0].entryType).toBe('recording');
    if (all.entries[0].entryType === 'recording') {
      expect(all.entries[0].linkedPhotoCount).toBe(2);
    }

    const audioOnly = buildUnifiedTimeline(media, recs, 'audio', 'all', UTC8);
    expect(audioOnly.entries.map((e) => e.key)).toEqual(['rec:rec1', 'media:voc1']);
    expect(audioOnly.counts.photo).toBe(1);

    const riskOnly = buildUnifiedTimeline(media, recs, 'all', 'risk', UTC8);
    expect(riskOnly.entries.map((e) => e.key)).toEqual(['media:v1']);
    expect(riskOnly.counts.all).toBe(4);
  });

  it('builds semantic media display titles instead of raw IMG filenames', () => {
    expect(
      buildMediaDisplayTitle(makeMedia({ id: '1', capturedAtMs: 0, caption: '月台尾板高度' })),
    ).toBe('月台尾板高度');
    expect(
      buildMediaDisplayTitle(makeMedia({ id: '2', capturedAtMs: 0, role: 'overview' })),
    ).toBe('全景基准图');
    expect(
      buildMediaDisplayTitle(
        makeMedia({
          id: '3',
          capturedAtMs: 0,
          dimensions: [
            { id: 'd1', p1: { xNorm: 0, yNorm: 0 }, p2: { xNorm: 1, yNorm: 1 }, value: 325, unit: 'mm', confidence: 'measured', createdAtMs: 0 },
            { id: 'd2', p1: { xNorm: 0, yNorm: 0 }, p2: { xNorm: 1, yNorm: 1 }, value: null, unit: 'mm', confidence: 'pending_scale_read', createdAtMs: 0 },
          ],
        }),
      ),
    ).toBe('尺寸特写 · 325mm / 待读尺');
    expect(
      buildMediaDisplayTitle(makeMedia({ id: '4', capturedAtMs: 0, kind: 'video', durationSec: 84 })),
    ).toBe('现场视频 · 1m24s');
    expect(formatDurationCompact(1800)).toBe('30m');
  });

  it('includes app_capture recordings and timestamped marks in timeline and INDEX.md', () => {
    const startMs = Date.parse('2026-12-21T16:10:40.000Z');
    const photoMs = Date.parse('2026-12-21T16:11:22.000Z');
    const directRec = makeRec({
      id: 'rec_direct',
      title: '冷链尾板口述纪要',
      startedAtMs: startMs,
      endedAtMs: startMs + 145_000,
      durationSec: 145,
      timeSource: 'app_capture',
      needsCalibration: false,
      interruptedReason: 'background_auto_saved',
      marks: [
        { id: 'm1', offsetSec: 42, label: '重点', tag: 'highlight', createdAtMs: startMs + 42_000 },
        { id: 'm2', offsetSec: 75, label: '尾板高度差', tag: 'risk', createdAtMs: startMs + 75_000 },
      ],
    });
    const photo = makeMedia({
      id: 'p1',
      capturedAtMs: photoMs,
      recordingAnchor: { recordingId: 'rec_direct', offsetSec: 42 },
    });

    const timeline = buildUnifiedTimeline([photo], [directRec], 'audio', 'all', UTC8);
    expect(timeline.counts.audio).toBe(1);
    expect(timeline.entries).toHaveLength(1);
    if (timeline.entries[0].entryType === 'recording') {
      expect(timeline.entries[0].linkedPhotoCount).toBe(1);
      expect(timeline.entries[0].recording.timeSource).toBe('app_capture');
    }

    const manifest: SurveyManifestV1 = {
      schemaVersion: 1,
      id: 'srv_test',
      title: '冷链调研',
      surveyDate: '2026-12-21',
      createdAtMs: startMs,
      updatedAtMs: startMs,
      subjects: [],
      inboxMediaIds: ['p1'],
      recordings: [directRec],
      media: { p1: photo },
    };
    const md = generateIndexMarkdown(manifest, { timezoneOffsetMin: UTC8 });
    expect(md).toContain('工具直录 · 切后台自动封口');
    expect(md).toContain('重点标记：00:42 重点 [亮点]；01:15 尾板高度差 [风险]');
  });
});

it('废片从正常时间轴移除，保留真实排序索引，恢复后回到原位', () => {
  const media = [makeMedia({id:'a', capturedAtMs:1, excluded:true}), makeMedia({id:'b', capturedAtMs:2})];
  const normal = buildUnifiedTimeline(media, [], 'all', 'all');
  expect(normal.entries.map(e=>e.id)).toEqual(['b']);
  expect(normal.entries[0]).toMatchObject({mediaIndex:1});
  expect(normal.counts.all).toBe(1);
  expect(buildUnifiedTimeline(media, [], 'all', 'trash').entries.map(e=>e.id)).toEqual(['a']);
  media[0].excluded=false;
  expect(buildUnifiedTimeline(media, [], 'all', 'all').entries.map(e=>e.id)).toEqual(['a','b']);
});
