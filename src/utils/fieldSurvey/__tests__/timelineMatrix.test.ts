import { describe, expect, it } from 'vitest';
import { matrixRows, mergeImportOrder } from '../timelineMatrix';
import { buildUnifiedTimeline } from '../timelineView';
import { attachRecordingAnchors } from '../grouping';
import type { MediaAssetMeta } from '../types';

function photo(id: string, sec: number, orderIndex = 0): MediaAssetMeta {
  return {
    id,
    kind: 'photo',
    contentFingerprint: id,
    originalRelPath: id + '.jpg',
    capturedTimeSource: 'exif',
    capturedAtMs: sec * 1000,
    orderIndex,
    role: 'unclassified',
    tags: [],
    dimensions: [],
  };
}

describe('补录编排', () => {
  it('首次逆序导入，按拍摄时间排列，无时间放最后', () => {
    const files = {
      a: photo('a', 100),
      b: photo('b', 2),
      c: { ...photo('c', 1), capturedTimeSource: 'file_mtime' as const },
    };
    const next = mergeImportOrder(files, new Set(Object.keys(files)));
    expect([next.b.orderIndex, next.a.orderIndex, next.c.orderIndex]).toEqual([0, 1, 2]);
  });
  it('插入历史素材保留人工前后关系、图钉与原始时间', () => {
    const files = {
      a: { ...photo('a', 20), pinId: 'p' },
      b: photo('b', 12, 1),
      c: photo('c', 30, 2),
      d: photo('d', 25, 3),
    };
    const next = mergeImportOrder(files, new Set(['d']));
    expect([next.a.orderIndex, next.b.orderIndex, next.d.orderIndex, next.c.orderIndex]).toEqual([
      0, 1, 2, 3,
    ]);
    expect(next.a).toEqual(files.a);
    expect(files.d.orderIndex).toBe(3);
  });
  it('按时间密度、分组建议和未知时间断开，同段可混排视频', () => {
    const items = [
      photo('a', 5),
      { ...photo('b', 73), kind: 'video' as const },
      photo('c', 78),
      { ...photo('d', 81), capturedTimeSource: 'file_mtime' as const },
    ];
    const { entries } = buildUnifiedTimeline(items, [], 'all', 'all', 0);
    expect(
      matrixRows(entries, 5, new Set()).map((r) => r.entryType === 'block' && r.items.length),
    ).toEqual([3, 1]);
    expect(matrixRows(entries, 1, new Set(['c']))).toHaveLength(4);
    expect(matrixRows(entries, 5, new Set(['b']))[2]).toMatchObject({ dayKey: '' });
  });
  it('跨日与录音结束均分段，筛选照片仍能找到录音', () => {
    const rec = {
      id: 'r',
      originalRelPath: 'r.wav',
      startedAtMs: 86350000,
      endedAtMs: 86410000,
      durationSec: 60,
      timeSource: 'manual' as const,
    };
    const media = attachRecordingAnchors(
      { a: photo('a', 86398), b: photo('b', 86403), c: photo('c', 86420) },
      [rec],
    );
    const { entries } = buildUnifiedTimeline(Object.values(media), [rec], 'photo', 'all', 0);
    const rows = matrixRows(entries, 60, new Set());
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({
      recordingId: 'r',
      items: [{ media: { recordingAnchor: { offsetSec: 53 } } }],
    });
    expect(rows[2]).toMatchObject({ recordingId: undefined });
  });
});

it('自动分段把跨整五分钟的连续拍摄放在一起，跨日、切组和长停顿仍分开', () => {
  const items = [23 * 60 + 58, 1440 + 9, 1440 + 11, 1440 + 14, 1440 + 15, 1440 + 24].map((minute, i) => ({
    ...photo(String(i), minute * 60),
    subjectId: i === 0 ? 'a' : i < 4 ? 'b' : 'c',
  }));
  const { entries } = buildUnifiedTimeline(items, [], 'all', 'all', 0);
  expect(
    matrixRows(entries, 'auto', new Set()).map(
      (row) => row.entryType === 'block' && row.items.map((e) => e.id),
    ),
  ).toEqual([['0'], ['1', '2', '3'], ['4'], ['5']]);
});
