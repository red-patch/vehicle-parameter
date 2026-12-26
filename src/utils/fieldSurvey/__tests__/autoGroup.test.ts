import { expect, it } from 'vitest';
import { planIncrementalImport } from '../grouping';
import type { SurveyManifestV1, MediaAssetMeta } from '../types';

it('百张乱序补录按时间和位置建组，保留原组、去重，缺时间留待归位', () => {
  const items: MediaAssetMeta[] = Array.from({ length: 100 }, (_, i) => ({
    id: String(i),
    contentFingerprint: String(i),
    originalRelPath: i + '.jpg',
    kind: 'photo',
    role: 'unclassified',
    tags: [],
    dimensions: [],
    orderIndex: i,
    capturedAtMs: i * 1000 + (i >= 40 ? 1000000 : 0),
    capturedTimeSource: i === 99 ? 'file_mtime' : 'exif',
    geo: { lat: 30, lng: i >= 80 ? 120.01 : 120, source: 'exif' },
  }));
  const project: SurveyManifestV1 = {
    schemaVersion: 1,
    id: 'p',
    title: '调研',
    createdAtMs: 1,
    updatedAtMs: 1,
    subjects: [{ id: 'old', order: 1, name: '原组', anchorViews: [], looseMediaIds: ['old'] }],
    media: { old: { ...items[0], id: 'old', contentFingerprint: 'old' } },
    recordings: [],
    inboxMediaIds: [],
  };
  let index = 0;
  const plan = planIncrementalImport(
    project,
    [...items].reverse().concat({ ...items[2], id: 'dup' }),
    () => String(++index),
  );
  expect(plan.inboxMediaIds).toEqual(['99']);
  expect(plan.skippedDuplicateIds).toEqual(['dup']);
  expect(plan.newSubjects.map((s) => s.name)).toEqual(['分组 2', '分组 3', '分组 4']);
  expect(plan.suggestedSubjectByMediaId).toMatchObject({
    0: 'old',
    1: '1',
    39: '1',
    40: '2',
    79: '2',
    80: '3',
    98: '3',
  });
  expect(planIncrementalImport(project, [items[1]], () => 'x').inboxMediaIds).toEqual(['1']);
});
