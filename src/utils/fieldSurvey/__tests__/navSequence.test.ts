import { describe, expect, it } from 'vitest';
import { buildNavSequence, navIndex, neighborOf } from '../navSequence';
import type { MediaAssetMeta } from '../types';

function media(
  id: string,
  orderIndex: number,
  capturedAtMs: number,
  patch: Partial<MediaAssetMeta> = {},
): MediaAssetMeta {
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
    ...patch,
  };
}

/** 时区偏移固定为 0：dayKey 只由 UTC 时刻决定，断言不受运行机器时区影响 */
const TZ = 0;
const day = (y: number, m: number, d: number, hh: number, mm: number) =>
  Date.UTC(y, m - 1, d, hh, mm);

describe('buildNavSequence', () => {
  it('按 orderIndex 优先、capturedAtMs 次序产出序列，并带上日期键与类型', () => {
    const seq = buildNavSequence(
      [
        media('c', 2, day(2026, 12, 27, 9, 0)),
        media('a', 0, day(2026, 12, 26, 8, 0)),
        media('b', 1, day(2026, 12, 26, 8, 30), { kind: 'video' }),
      ],
      'a',
      TZ,
    );

    expect(seq).toEqual([
      { id: 'a', dayKey: '2026-12-26', timestampMs: day(2026, 12, 26, 8, 0), kind: 'photo' },
      { id: 'b', dayKey: '2026-12-26', timestampMs: day(2026, 12, 26, 8, 30), kind: 'video' },
      { id: 'c', dayKey: '2026-12-27', timestampMs: day(2026, 12, 27, 9, 0), kind: 'photo' },
    ]);
  });

  it('跨天不截断：不同 dayKey 的素材仍在同一条序列里', () => {
    const seq = buildNavSequence(
      [
        media('d1', 0, day(2026, 12, 26, 23, 50)),
        media('d2', 1, day(2026, 12, 27, 0, 10)),
      ],
      'd1',
      TZ,
    );
    expect(seq.map((s) => s.dayKey)).toEqual(['2026-12-26', '2026-12-27']);
    expect(neighborOf(seq, 'd1', 1)?.id).toBe('d2');
  });

  it('过滤废片，但当前打开的那一条即使是废片也留在序列里', () => {
    const items = [
      media('a', 0, day(2026, 12, 26, 8, 0)),
      media('b', 1, day(2026, 12, 26, 8, 10), { excluded: true }),
      media('c', 2, day(2026, 12, 26, 8, 20), { excluded: true }),
      media('d', 3, day(2026, 12, 26, 8, 30)),
    ];

    // 打开正常素材：废片全部不出现
    expect(buildNavSequence(items, 'a', TZ).map((s) => s.id)).toEqual(['a', 'd']);
    // 打开废片本身：只保留它自己，其余废片仍被过滤
    expect(buildNavSequence(items, 'b', TZ).map((s) => s.id)).toEqual(['a', 'b', 'd']);
    // 没有当前素材（未打开弹窗）时全部按废片过滤
    expect(buildNavSequence(items, null, TZ).map((s) => s.id)).toEqual(['a', 'd']);
  });

  it('时间不可信（file_mtime）的条目 dayKey 为空并排到最后', () => {
    const seq = buildNavSequence(
      [
        media('known-late', 0, day(2026, 12, 27, 10, 0)),
        media('unknown', 1, day(2026, 12, 20, 10, 0), { capturedTimeSource: 'file_mtime' }),
        media('known-early', 2, day(2026, 12, 26, 7, 0)),
      ],
      'known-late',
      TZ,
    );

    expect(seq.map((s) => s.id)).toEqual(['known-late', 'known-early', 'unknown']);
    expect(seq[2].dayKey).toBe('');
    // 未知时间的条目保留原始时间戳，但不据此编日期
    expect(seq[2].timestampMs).toBe(day(2026, 12, 20, 10, 0));
  });

  it('语音备注也进序列（不只是照片与视频）', () => {
    const seq = buildNavSequence(
      [
        media('p', 0, day(2026, 12, 26, 8, 0)),
        media('v', 1, day(2026, 12, 26, 8, 5), { kind: 'video' }),
        media('a', 2, day(2026, 12, 26, 8, 10), { kind: 'audio' }),
      ],
      'p',
      TZ,
    );
    expect(seq.map((s) => s.kind)).toEqual(['photo', 'video', 'audio']);
  });

  it('不修改入参顺序', () => {
    const input = [media('b', 1, day(2026, 12, 26, 8, 10)), media('a', 0, day(2026, 12, 26, 8, 0))];
    buildNavSequence(input, 'a', TZ);
    expect(input.map((m) => m.id)).toEqual(['b', 'a']);
  });
});

describe('navIndex / neighborOf', () => {
  const seq = buildNavSequence(
    [
      media('a', 0, day(2026, 12, 26, 8, 0)),
      media('b', 1, day(2026, 12, 26, 8, 10)),
      media('c', 2, day(2026, 12, 27, 8, 20)),
    ],
    'b',
    TZ,
  );

  it('返回当前素材在序列里的下标，找不到返回 -1', () => {
    expect(navIndex(seq, 'a')).toBe(0);
    expect(navIndex(seq, 'c')).toBe(2);
    expect(navIndex(seq, '不存在')).toBe(-1);
  });

  it('上一条 / 下一条按方向取相邻项', () => {
    expect(neighborOf(seq, 'b', -1)?.id).toBe('a');
    expect(neighborOf(seq, 'b', 1)?.id).toBe('c');
  });

  it('到边界返回 null', () => {
    expect(neighborOf(seq, 'a', -1)).toBeNull();
    expect(neighborOf(seq, 'c', 1)).toBeNull();
  });

  it('当前素材不在序列里时两个方向都是 null', () => {
    expect(neighborOf(seq, '不存在', 1)).toBeNull();
    expect(neighborOf(seq, '不存在', -1)).toBeNull();
  });

  it('空序列安全返回', () => {
    expect(navIndex([], 'a')).toBe(-1);
    expect(neighborOf([], 'a', 1)).toBeNull();
  });
});
