import { describe, expect, it, vi } from 'vitest';
import {
  assignMediaBatchToSubject,
  attachRecordingAnchors,
  buildDimensionsSummaryCsv,
  buildDimensionsSummaryMarkdown,
  buildExportPathPlan,
  buildFieldSurveyAgentPrompt,
  buildZipStoreBuffer,
  bytesToSliceable,
  calibrateRecordingToPhoto,
  computeContentFingerprint,
  computeRecordingAnchor,
  computeWorkingDimensions,
  crc32Bytes,
  detachMediaFromAllContainers,
  FIELD_SURVEY_SCHEMA_VERSION,
  formatDimensionPillLabel,
  formatMediaFilename,
  formatProjectRootFolderName,
  formatSubjectFolderName,
  generateIndexMarkdown,
  haversineDistanceMeters,
  inferSurveyDate,
  parseExifDateTime,
  parseIso6709,
  parseIsoBmffMetadata,
  parsePhotoExifMetadata,
  parseQuicktimeCreationDate,
  planIncrementalImport,
  promoteMediaToAnchorView,
  QT_EPOCH_OFFSET_SEC,
  renderAnnotationsToCanvas,
  reorderTimelineMedia,
  sanitizeFilenameSegment,
  splitSubjectAtTimelineIndex,
  suggestTimelineBreaks,
  updatePinMeta,
  WEBKIT_MAX_CANVAS_AREA,
  type Canvas2DLike,
  type MediaAssetMeta,
  type RecordingTrackMeta,
  type SurveyManifestV1,
} from '../index';

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const a of arrays) {
    out.set(a, pos);
    pos += a.byteLength;
  }
  return out;
}

function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.byteLength, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(payload, 8);
  return out;
}

function makeMvhdV0(ctimeUnixSec: number, mtimeUnixSec: number, timescale: number, duration: number): Uint8Array {
  const payload = new Uint8Array(20);
  const view = new DataView(payload.buffer);
  payload[0] = 0; // version 0
  view.setUint32(4, ctimeUnixSec + QT_EPOCH_OFFSET_SEC, false);
  view.setUint32(8, mtimeUnixSec + QT_EPOCH_OFFSET_SEC, false);
  view.setUint32(12, timescale, false);
  view.setUint32(16, duration, false);
  return makeBox('mvhd', payload);
}

function makeMdtaMeta(entries: Array<[string, string]>): Uint8Array {
  const enc = new TextEncoder();
  const keyChunks: Uint8Array[] = [];
  const ilstChunks: Uint8Array[] = [];

  entries.forEach(([key, value], idx) => {
    const keyBytes = enc.encode(key);
    const keyEntry = new Uint8Array(8 + keyBytes.byteLength);
    const kView = new DataView(keyEntry.buffer);
    kView.setUint32(0, keyEntry.byteLength, false);
    keyEntry.set(enc.encode('mdta'), 4);
    keyEntry.set(keyBytes, 8);
    keyChunks.push(keyEntry);

    const valBytes = enc.encode(value);
    const dataPayload = new Uint8Array(8 + valBytes.byteLength);
    const dView = new DataView(dataPayload.buffer);
    dView.setUint32(0, 1, false); // UTF-8
    dataPayload.set(valBytes, 8);
    const dataBox = makeBox('data', dataPayload);

    const itemBox = new Uint8Array(8 + dataBox.byteLength);
    const iView = new DataView(itemBox.buffer);
    iView.setUint32(0, itemBox.byteLength, false);
    iView.setUint32(4, idx + 1, false); // 1-based key index
    itemBox.set(dataBox, 8);
    ilstChunks.push(itemBox);
  });

  const keysHeader = new Uint8Array(8);
  new DataView(keysHeader.buffer).setUint32(4, entries.length, false);
  const keysBox = makeBox('keys', concatBytes(keysHeader, ...keyChunks));
  const ilstBox = makeBox('ilst', concatBytes(...ilstChunks));
  return makeBox('meta', concatBytes(new Uint8Array(4), keysBox, ilstBox));
}

describe('isoBmffReader', () => {
  it('解析位于文件尾部的 MOV moov + mdta keys/ilst (GPS、精度与带时区创建时间)', async () => {
    const startUnix = Math.floor(Date.parse('2026-12-23T18:47:58+08:00') / 1000);
    const endUnix = startUnix + 8;
    const ftyp = makeBox('ftyp', new Uint8Array(16));
    const mdat = makeBox('mdat', new Uint8Array(64 * 1024)); // 模拟大体积视频体
    const mvhd = makeMvhdV0(startUnix, endUnix, 600, 4064); // 6.773s
    const meta = makeMdtaMeta([
      ['com.apple.quicktime.location.ISO6709', '+22.7634+114.0272+058.347/'],
      ['com.apple.quicktime.location.accuracy.horizontal', '8.906037'],
      ['com.apple.quicktime.creationdate', '2026-12-23T18:47:58+0800'],
    ]);
    const moov = makeBox('moov', concatBytes(mvhd, meta));
    const fileBytes = concatBytes(ftyp, mdat, moov);

    const parsed = await parseIsoBmffMetadata(bytesToSliceable(fileBytes), { isAudio: false });
    expect(parsed.durationSec).toBeCloseTo(6.773, 3);
    expect(parsed.startedAtMs).toBe(Date.parse('2026-12-23T18:47:58+08:00'));
    expect(parsed.needsCalibration).toBe(false);
    expect(parsed.geo).toEqual({
      lat: 22.7634,
      lng: 114.0272,
      altM: 58.347,
      accuracyM: 8.906037,
      source: 'quicktime',
    });
  });

  it('识别 iPhone 语音备忘录 .m4a 停录/导出时刻并反推起点且标记 needsCalibration', async () => {
    const exportUnix = Math.floor(Date.parse('2026-12-26T00:03:26+08:00') / 1000);
    const mvhd = makeMvhdV0(exportUnix, exportUnix + 1, 48000, 863232); // 17.984s
    const moov = makeBox('moov', mvhd);
    const fileBytes = concatBytes(makeBox('ftyp', new Uint8Array(12)), moov);

    const parsed = await parseIsoBmffMetadata(bytesToSliceable(fileBytes), { isAudio: true });
    expect(parsed.durationSec).toBeCloseTo(17.984, 3);
    expect(parsed.endedAtMs).toBe(exportUnix * 1000);
    expect(parsed.startedAtMs).toBe(exportUnix * 1000 - 17984);
    expect(parsed.needsCalibration).toBe(true);
    expect(parsed.geo).toBeUndefined();
  });

  it('兼容旧版 udta -> ©xyz GPS 兜底', async () => {
    const enc = new TextEncoder();
    const coord = enc.encode('+31.2304+121.4737/');
    const xyzPayload = new Uint8Array(4 + coord.byteLength);
    new DataView(xyzPayload.buffer).setUint16(0, coord.byteLength, false);
    xyzPayload.set(coord, 4);
    const udta = makeBox('udta', makeBox('\xa9xyz', xyzPayload));
    const mvhd = makeMvhdV0(1_766_500_000, 1_766_500_010, 1000, 10000);
    const moov = makeBox('moov', concatBytes(mvhd, udta));

    const parsed = await parseIsoBmffMetadata(bytesToSliceable(moov));
    expect(parsed.geo?.lat).toBeCloseTo(31.2304, 4);
    expect(parsed.geo?.lng).toBeCloseTo(121.4737, 4);
  });

  it('parseIso6709 与 parseQuicktimeCreationDate 边界处理', () => {
    expect(parseIso6709('invalid')).toBeUndefined();
    expect(parseIso6709('+95.0+120.0/')).toBeUndefined();
    expect(parseQuicktimeCreationDate('2026-12-23T18:47:58+0800')).toBe(
      Date.parse('2026-12-23T18:47:58+08:00'),
    );
  });
});

describe('exifReader', () => {
  it('按显式 OffsetTimeOriginal 或本地/指定偏移解析 EXIF 时间，避免 UTC 8 小时错位', () => {
    const withOffset = parseExifDateTime('2026:12:23 18:49:11', '+08:00');
    expect(withOffset).toBe(Date.parse('2026-12-23T18:49:11+08:00'));

    const withoutOffset = parseExifDateTime('2026:12:23 18:49:11', undefined, 480);
    expect(withoutOffset).toBe(Date.parse('2026-12-23T18:49:11+08:00'));
  });

  it('无 EXIF 的字节流安全回退到 file_mtime', async () => {
    const dummy = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]);
    const fallbackMs = Date.parse('2026-12-25T10:00:00+08:00');
    const res = await parsePhotoExifMetadata(dummy, { fileLastModifiedMs: fallbackMs });
    expect(res.capturedTimeSource).toBe('file_mtime');
    expect(res.capturedAtMs).toBe(fallbackMs);
  });

  it('兼容新版 iPhone HEIC（ftyp 含 MiHB/MiHA）提取内嵌 TIFF EXIF 切片', async () => {
    const { extractEmbeddedExifTiffSlice } = await import('../exifReader');
    const fakeHeic = concatBytes(
      new TextEncoder().encode('\x00\x00\x004ftypheic\x00\x00\x00\x00mif1MiHBMiHAheix'),
      new Uint8Array(64),
      new Uint8Array([0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08]),
    );
    const slice = extractEmbeddedExifTiffSlice(fakeHeic);
    expect(slice).toBeDefined();
    expect(slice![0]).toBe(0x4d); // 'M'
    expect(slice![1]).toBe(0x4d); // 'M'
    expect(slice![3]).toBe(0x2a); // 42
  });

  it('回归锁：parsePhotoExifMetadata 必须按 OffsetTimeOriginal 精确解析真实 TIFF EXIF 时间与 GPS', async () => {
    // 构造小端 TIFF: IFD0 -> ExifIFD (0x8769) + GPSIFD (0x8825)
    // IFD0 at 8: 2 entries -> 2 + 24 + 4 = 30B (ends at 38)
    // ExifIFD at 38: 2 entries (DateTimeOriginal 0x9003, OffsetTimeOriginal 0x9011) -> 30B (ends at 68)
    // GPSIFD at 68: 4 entries (LatRef 1, Lat 2, LngRef 3, Lng 4) -> 2 + 48 + 4 = 54B (ends at 122)
    // Data area starts at 122
    const buf = new Uint8Array(256);
    const dv = new DataView(buf.buffer);
    const enc = new TextEncoder();

    buf.set([0x49, 0x49, 0x2a, 0x00], 0);
    dv.setUint32(4, 8, true);

    const writeEntry = (pos: number, tag: number, type: number, count: number, val: number) => {
      dv.setUint16(pos, tag, true);
      dv.setUint16(pos + 2, type, true);
      dv.setUint32(pos + 4, count, true);
      dv.setUint32(pos + 8, val, true);
    };

    const writeRational = (pos: number, num: number, den: number) => {
      dv.setUint32(pos, num, true);
      dv.setUint32(pos + 4, den, true);
    };

    // IFD0 at 8
    dv.setUint16(8, 2, true);
    writeEntry(10, 0x8769, 4, 1, 38); // ExifIFDPointer
    writeEntry(22, 0x8825, 4, 1, 68); // GPSInfoIFDPointer
    dv.setUint32(34, 0, true);

    // ExifIFD at 38
    dv.setUint16(38, 2, true);
    writeEntry(40, 0x9003, 2, 20, 122); // DateTimeOriginal
    writeEntry(52, 0x9011, 2, 7, 142);  // OffsetTimeOriginal
    dv.setUint32(64, 0, true);

    buf.set(enc.encode('2026:12:23 18:49:11\0'), 122);
    buf.set(enc.encode('+09:00\0'), 142);

    // GPSIFD at 68 (22°45'48" N, 114°01'38" E)
    dv.setUint16(68, 4, true);
    dv.setUint16(70, 0x0001, true); dv.setUint16(72, 2, true); dv.setUint32(74, 2, true); buf[78] = 0x4e; // 'N'
    writeEntry(82, 0x0002, 5, 3, 150);
    dv.setUint16(94, 0x0003, true); dv.setUint16(96, 2, true); dv.setUint32(98, 2, true); buf[102] = 0x45; // 'E'
    writeEntry(106, 0x0004, 5, 3, 174);
    dv.setUint32(118, 0, true);

    writeRational(150, 22, 1);
    writeRational(158, 45, 1);
    writeRational(166, 48, 1);
    writeRational(174, 114, 1);
    writeRational(182, 1, 1);
    writeRational(190, 38, 1);

    const parsed = await parsePhotoExifMetadata(buf, {
      fileLastModifiedMs: Date.parse('2026-12-25T00:00:00Z'),
      fallbackTimezoneOffsetMin: 480,
    });
    expect(parsed.capturedTimeSource).toBe('exif');
    expect(parsed.capturedAtMs).toBe(Date.parse('2026-12-23T18:49:11+09:00'));
    expect(parsed.geo?.lat).toBeCloseTo(22 + 45 / 60 + 48 / 3600, 5);
    expect(parsed.geo?.lng).toBeCloseTo(114 + 1 / 60 + 38 / 3600, 5);
  });
});

describe('manifestOps & lightPack', () => {
  it('严格维持单归属不变式（切段、移动底图、晋升底图、重排、更新图钉）', () => {
    const t0 = Date.parse('2026-12-25T14:00:00+08:00');
    const mk = (id: string, idx: number, role: MediaAssetMeta['role'] = 'unclassified'): MediaAssetMeta => ({
      id,
      kind: 'photo',
      contentFingerprint: `fp_${id}`,
      originalRelPath: `${id}.jpg`,
      capturedAtMs: t0 + idx * 60_000,
      capturedTimeSource: 'exif',
      role,
      tags: [],
      dimensions: [],
      orderIndex: idx,
    });

    const initial: SurveyManifestV1 = {
      schemaVersion: FIELD_SURVEY_SCHEMA_VERSION,
      id: 'srv_ops',
      title: '单归属测试',
      createdAtMs: t0,
      updatedAtMs: t0,
      subjects: [],
      inboxMediaIds: ['m1', 'm2', 'm3'],
      recordings: [],
      media: { m1: mk('m1', 0), m2: mk('m2', 1), m3: mk('m3', 2) },
    };

    // 1. 初始无分组切段：自动拆为分组 1 (m1) 与分组 2 (m2, m3)
    const split = splitSubjectAtTimelineIndex(initial, ['m1', 'm2', 'm3'], 1);
    expect(split.createdSubjectIds).toHaveLength(2);
    expect(split.manifest.subjects[0].looseMediaIds).toEqual(['m1']);
    expect(split.manifest.subjects[1].looseMediaIds).toEqual(['m2', 'm3']);
    expect(split.manifest.inboxMediaIds).toEqual([]);

    const [s1, s2] = split.manifest.subjects;

    // 2. 把 m2 晋升为 s2 全景底图，打图钉并挂 m3
    let m = promoteMediaToAnchorView(split.manifest, 'm2', s2.id, '主视角', () => 'v_m2');
    m = {
      ...m,
      subjects: m.subjects.map((s) =>
        s.id === s2.id
          ? {
              ...s,
              anchorViews: s.anchorViews.map((v) =>
                v.id === 'v_m2'
                  ? { ...v, pins: [{ id: 'p1', number: 1, xNorm: 0.2, yNorm: 0.3, tags: [], mediaIds: [] }] }
                  : v,
              ),
            }
          : s,
      ),
    };
    m = assignMediaBatchToSubject(m, ['m3'], s2.id, 'p1');
    expect(m.subjects.find((s) => s.id === s2.id)!.anchorViews[0].pins[0].mediaIds).toEqual(['m3']);

    // 3. 更新图钉坐标与标签（越界坐标自动钳制到 [0, 1]）
    m = updatePinMeta(m, 'v_m2', 'p1', { title: '排水管', tags: ['risk'], xNorm: 1.5, yNorm: -0.2 });
    const pin = m.subjects.find((s) => s.id === s2.id)!.anchorViews[0].pins[0];
    expect(pin.title).toBe('排水管');
    expect(pin.tags).toEqual(['risk']);
    expect(pin.xNorm).toBe(1);
    expect(pin.yNorm).toBe(0);

    // 4. 把挂在图钉 p1 下的 m3 晋升为 s2 底图：必须从 p1.mediaIds 摘除
    m = promoteMediaToAnchorView(m, 'm3', s2.id, '副视角', () => 'v_m3');
    expect(m.subjects.find((s) => s.id === s2.id)!.anchorViews[0].pins[0].mediaIds).toEqual([]);

    // 5. 把作为底图的 m2 移动至 s1：必须从 s2.anchorViews 摘除，防止跨组重复导出
    m = assignMediaBatchToSubject(m, ['m2'], s1.id);
    expect(m.subjects.find((s) => s.id === s2.id)!.anchorViews.some((v) => v.mediaId === 'm2')).toBe(false);
    expect(m.subjects.find((s) => s.id === s1.id)!.looseMediaIds).toContain('m2');

    // 6. 直接摘除底图 m3 时应安全保持容器干净
    m = detachMediaFromAllContainers(m, ['m3']);
    expect(m.subjects.find((s) => s.id === s2.id)!.anchorViews).toHaveLength(0);

    // 7. 顺序重排
    m = reorderTimelineMedia(m, ['m1', 'm2', 'm3'], 2, 0);
    expect(m.media.m3.orderIndex).toBe(0);
    expect(m.media.m1.orderIndex).toBe(1);
    expect(m.media.m2.orderIndex).toBe(2);

    // 8. buildExportPathPlan 跨分组去重双重保护
    const dupPlan = buildExportPathPlan({
      ...m,
      subjects: [
        { id: 'sa', order: 1, name: 'A', anchorViews: [], looseMediaIds: ['m1'] },
        { id: 'sb', order: 2, name: 'B', anchorViews: [], looseMediaIds: ['m1'] },
      ],
    }, 480);
    expect(dupPlan.mediaExportedPaths.m1.startsWith('01_A/')).toBe(true);
  });

  it('轻包导出跳过视频时 INDEX.md 输出明确说明且不生成断链', () => {
    const t0 = Date.parse('2026-12-25T14:00:00+08:00');
    const md = generateIndexMarkdown(
      {
        schemaVersion: FIELD_SURVEY_SCHEMA_VERSION,
        id: 'srv_lp',
        title: '轻包测试',
        surveyDate: '2026-12-25',
        createdAtMs: t0,
        updatedAtMs: t0,
        subjects: [{ id: 's1', order: 1, name: '冷库', anchorViews: [], looseMediaIds: ['v1'] }],
        inboxMediaIds: [],
        recordings: [],
        media: {
          v1: {
            id: 'v1',
            kind: 'video',
            contentFingerprint: 'fpv1',
            originalRelPath: 'IMG_9999.MOV',
            capturedAtMs: t0,
            capturedTimeSource: 'quicktime',
            durationSec: 42,
            role: 'video',
            tags: [],
            dimensions: [],
            orderIndex: 0,
            omittedInLightPack: true,
          },
        },
      },
      { timezoneOffsetMin: 480 },
    );
    expect(md).toContain('轻包已跳过大视频（原片：IMG_9999.MOV，请单独 AirDrop）');
    expect(md).not.toContain('`01_冷库/');
  });
});

describe('agentPrompt & dimension summary exports', () => {
  it('生成外部 Agent 投喂指令及 Markdown / CSV（含 UTF-8 BOM）尺寸汇总表', () => {
    const prompt = buildFieldSurveyAgentPrompt({
      absDirPath: '/Users/demo/field-surveys/2026-12-25_测试',
      title: '测试调研',
      surveyDate: '2026-12-25',
      hasPendingScale: true,
      uncalibratedRecCount: 1,
    });
    expect(prompt).toContain('/Users/demo/field-surveys/2026-12-25_测试');
    expect(prompt).toContain('skills/field-survey/SKILL.md');
    expect(prompt).toContain('1 条未校准起点');
    expect(prompt).toContain('pending_scale_read');

    const t0 = Date.parse('2026-12-25T14:00:00+08:00');
    const manifest: SurveyManifestV1 = {
      schemaVersion: FIELD_SURVEY_SCHEMA_VERSION,
      id: 'srv_exp',
      title: '冷库测试',
      surveyDate: '2026-12-25',
      createdAtMs: t0,
      updatedAtMs: t0,
      subjects: [{ id: 's1', order: 1, name: '泊位1', anchorViews: [], looseMediaIds: ['m1'] }],
      inboxMediaIds: [],
      recordings: [],
      media: {
        m1: {
          id: 'm1',
          kind: 'photo',
          contentFingerprint: 'fp1',
          originalRelPath: '1.jpg',
          exportedRelPath: '01_泊位1/001_140000_特写.jpg',
          capturedAtMs: t0,
          capturedTimeSource: 'exif',
          role: 'closeup',
          tags: [],
          dimensions: [
            {
              id: 'd1',
              p1: { xNorm: 0, yNorm: 0 },
              p2: { xNorm: 1, yNorm: 0 },
              label: '门框,净宽',
              value: 2450,
              unit: 'mm',
              confidence: 'measured',
              createdAtMs: t0,
            },
          ],
          orderIndex: 0,
        },
      },
    };

    const md = buildDimensionsSummaryMarkdown(manifest);
    expect(md).toContain('| 泊位1 | - | 门框,净宽 | 2450 | mm | 实测 | - | `01_泊位1/001_140000_特写.jpg` |');

    const csv = buildDimensionsSummaryCsv(manifest);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"门框,净宽"');
    expect(csv).toContain('2450');
  });
});

describe('grouping & fingerprints', () => {
  it('快速内容指纹对大文件首尾变化敏感且稳定', async () => {
    const a = new Uint8Array(12_000).fill(7);
    const b = new Uint8Array(12_000).fill(7);
    b[11_999] = 8;
    const fpA1 = await computeContentFingerprint(bytesToSliceable(a));
    const fpA2 = await computeContentFingerprint(bytesToSliceable(a));
    const fpB = await computeContentFingerprint(bytesToSliceable(b));
    expect(fpA1).toBe(fpA2);
    expect(fpA1).not.toBe(fpB);
  });

  it('时间断档 > 15 分钟或 GPS 位移 > 200 米触发自动切段建议，且跳过 file_mtime', () => {
    const t0 = Date.parse('2026-12-25T14:00:00+08:00');
    const makeItem = (id: string, offsetMin: number, lat: number, lng: number, src: MediaAssetMeta['capturedTimeSource'] = 'exif'): MediaAssetMeta => ({
      id,
      kind: 'photo',
      contentFingerprint: `fp_${id}`,
      originalRelPath: `${id}.jpg`,
      capturedAtMs: t0 + offsetMin * 60_000,
      capturedTimeSource: src,
      geo: { lat, lng, source: 'exif' },
      role: 'closeup',
      tags: [],
      dimensions: [],
      orderIndex: offsetMin,
    });

    const items = [
      makeItem('m1', 0, 22.7634, 114.0272),
      makeItem('m2', 2, 22.7635, 114.0273),
      makeItem('m3', 20, 22.7635, 114.0273), // > 15 min
      makeItem('m4', 22, 22.7670, 114.0273), // > 200 m
      makeItem('m5', 99, 22.8000, 114.1000, 'file_mtime'), // 无 EXIF 不触发切段
    ];

    const breaks = suggestTimelineBreaks(items);
    expect(breaks).toHaveLength(2);
    expect(breaks[0]).toMatchObject({ prevMediaId: 'm2', nextMediaId: 'm3', reason: 'time_gap' });
    expect(breaks[1]).toMatchObject({ prevMediaId: 'm3', nextMediaId: 'm4', reason: 'geo_jump' });
    expect(haversineDistanceMeters({ lat: 22.7635, lng: 114.0273 }, { lat: 22.767, lng: 114.0273 })).toBeGreaterThan(200);
  });

  it('录音锚点计算、一键对齐照片与增量导入去重/归位', () => {
    const t0 = Date.parse('2026-12-25T14:05:00+08:00');
    const rawRec: RecordingTrackMeta = {
      id: 'r1',
      originalRelPath: 'memo.m4a',
      startedAtMs: t0 + 60_000,
      endedAtMs: t0 + 660_000,
      durationSec: 600,
      timeSource: 'quicktime',
      needsCalibration: true,
    };

    const calibrated = calibrateRecordingToPhoto(rawRec, t0);
    expect(calibrated.startedAtMs).toBe(t0);
    expect(calibrated.endedAtMs).toBe(t0 + 600_000);
    expect(calibrated.needsCalibration).toBe(false);
    expect(computeRecordingAnchor(t0 + 428_000, [calibrated])).toEqual({
      recordingId: 'r1',
      offsetSec: 428,
    });

    const m1: MediaAssetMeta = {
      id: 'm1',
      kind: 'photo',
      contentFingerprint: 'fp_1',
      originalRelPath: '1.jpg',
      capturedAtMs: t0 + 10_000,
      capturedTimeSource: 'exif',
      role: 'overview',
      tags: [],
      dimensions: [],
      orderIndex: 0,
    };
    const m2: MediaAssetMeta = {
      id: 'm2',
      kind: 'photo',
      contentFingerprint: 'fp_2',
      originalRelPath: '2.jpg',
      capturedAtMs: t0 + 120_000,
      capturedTimeSource: 'exif',
      role: 'closeup',
      tags: [],
      dimensions: [],
      orderIndex: 1,
    };

    const manifest: SurveyManifestV1 = {
      schemaVersion: FIELD_SURVEY_SCHEMA_VERSION,
      id: 'proj_1',
      title: '雪峰冷链深圳月台调研',
      createdAtMs: Date.parse('2026-12-28T09:00:00+08:00'),
      updatedAtMs: Date.parse('2026-12-28T09:00:00+08:00'),
      subjects: [
        {
          id: 's1',
          order: 1,
          name: '1号冷库月台',
          anchorViews: [{ id: 'v1', title: '全景', mediaId: 'm1', pins: [] }],
          looseMediaIds: ['m2'],
        },
      ],
      inboxMediaIds: [],
      recordings: [calibrated],
      media: attachRecordingAnchors({ m1, m2 }, [calibrated]),
    };

    // 即使 3 天后回溯建项，调研日期仍还原为真实拍摄日 2026-12-25
    expect(inferSurveyDate(manifest.media, manifest.createdAtMs, 480)).toBe('2026-12-25');
    expect(manifest.media.m2.recordingAnchor).toEqual({ recordingId: 'r1', offsetSec: 120 });

    const plan = planIncrementalImport(manifest, [
      { ...m1, id: 'dup_m1' }, // 指纹重复
      {
        id: 'late_in_span',
        kind: 'photo',
        contentFingerprint: 'fp_new_1',
        originalRelPath: '3.jpg',
        capturedAtMs: t0 + 60_000,
        capturedTimeSource: 'exif',
        role: 'closeup',
        tags: [],
        dimensions: [],
        orderIndex: 2,
      },
      {
        id: 'wechat_img',
        kind: 'photo',
        contentFingerprint: 'fp_new_2',
        originalRelPath: 'wx.jpg',
        capturedAtMs: t0 + 50_000,
        capturedTimeSource: 'file_mtime',
        role: 'unclassified',
        tags: [],
        dimensions: [],
        orderIndex: 3,
      },
    ]);

    expect(plan.skippedDuplicateIds).toEqual(['dup_m1']);
    expect(plan.suggestedSubjectByMediaId).toEqual({ late_in_span: 's1' });
    expect(plan.inboxMediaIds).toEqual(['wechat_img']);
  });
});

describe('naming & indexMarkdown', () => {
  it('规范命名覆盖尺寸摘要、标签优先级、时间待考与字符清洗', () => {
    expect(sanitizeFilenameSegment('1号/冷库:月台 *测试*')).toBe('1号_冷库_月台_测试');

    const baseTime = Date.parse('2026-12-25T14:05:38+08:00');
    const closeup: MediaAssetMeta = {
      id: 'm2',
      kind: 'photo',
      contentFingerprint: 'fp2',
      originalRelPath: 'IMG_002.HEIC',
      capturedAtMs: baseTime,
      capturedTimeSource: 'exif',
      role: 'closeup',
      tags: ['highlight', 'risk'],
      dimensions: [
        { id: 'd1', p1: { xNorm: 0.1, yNorm: 0.1 }, p2: { xNorm: 0.5, yNorm: 0.1 }, value: 325, unit: 'mm', confidence: 'measured', createdAtMs: baseTime },
        { id: 'd2', p1: { xNorm: 0.1, yNorm: 0.2 }, p2: { xNorm: 0.5, yNorm: 0.2 }, value: 85, unit: 'mm', confidence: 'measured', createdAtMs: baseTime },
      ],
      orderIndex: 1,
    };

    expect(
      formatMediaFilename(closeup, { seqNumber: 2, pinNumber: 1, outputExt: 'jpg', timezoneOffsetMin: 480 }),
    ).toBe('002_140538_#1_特写_325x85mm_风险.jpg');

    const wxImg: MediaAssetMeta = {
      ...closeup,
      id: 'm3',
      capturedTimeSource: 'file_mtime',
      dimensions: [],
      tags: [],
      caption: '门框胶条老化细节',
    };
    expect(formatMediaFilename(wxImg, { seqNumber: 3, timezoneOffsetMin: 480 })).toBe(
      '003_时间待考_特写_门框胶条老化细节.heic',
    );

    expect(formatSubjectFolderName({ order: 1, name: '1号冷库月台', conditionTag: '满载' })).toBe(
      '01_1号冷库月台_满载',
    );
    expect(
      formatProjectRootFolderName(
        { title: '雪峰冷链深圳月台调研', surveyDate: '2026-12-25', createdAtMs: baseTime },
        480,
      ),
    ).toBe('2026-12-25_雪峰冷链深圳月台调研');
  });

  it('生成完整 5 段结构 INDEX.md 与无重名导出路径计划', () => {
    const t0 = Date.parse('2026-12-25T14:05:00+08:00');
    const manifest: SurveyManifestV1 = {
      schemaVersion: FIELD_SURVEY_SCHEMA_VERSION,
      id: 'p1',
      title: '雪峰冷链深圳月台调研',
      surveyDate: '2026-12-25',
      locationLabel: '深圳宝安雪峰冷链',
      createdAtMs: t0,
      updatedAtMs: t0,
      recordings: [
        {
          id: 'r1',
          originalRelPath: '五和大道.m4a',
          title: '现场走场全程',
          startedAtMs: t0,
          endedAtMs: t0 + 1800_000,
          durationSec: 1800,
          timeSource: 'quicktime',
          needsCalibration: true,
        },
      ],
      subjects: [
        {
          id: 's1',
          order: 1,
          name: '1号冷库月台',
          conditionTag: '满载',
          anchorViews: [
            {
              id: 'v1',
              title: '月台正面全景',
              mediaId: 'm1',
              pins: [
                {
                  id: 'pin1',
                  number: 1,
                  xNorm: 0.42,
                  yNorm: 0.65,
                  title: '防撞胶块',
                  tags: ['risk'],
                  mediaIds: ['m2'],
                },
              ],
            },
          ],
          looseMediaIds: [],
        },
      ],
      inboxMediaIds: [],
      media: {
        m1: {
          id: 'm1',
          kind: 'photo',
          contentFingerprint: 'fp1',
          originalRelPath: 'IMG_4423.HEIC',
          capturedAtMs: t0 + 12_000,
          capturedTimeSource: 'exif',
          geo: { lat: 22.7634, lng: 114.0272, source: 'exif' },
          subjectId: 's1',
          role: 'overview',
          tags: [],
          dimensions: [],
          orderIndex: 0,
        },
        m2: {
          id: 'm2',
          kind: 'photo',
          contentFingerprint: 'fp2',
          originalRelPath: 'IMG_4426.HEIC',
          capturedAtMs: t0 + 38_000,
          capturedTimeSource: 'exif',
          subjectId: 's1',
          pinId: 'pin1',
          recordingAnchor: { recordingId: 'r1', offsetSec: 38 },
          role: 'closeup',
          tags: ['risk'],
          dimensions: [
            {
              id: 'd1',
              p1: { xNorm: 0.2, yNorm: 0.5 },
              p2: { xNorm: 0.8, yNorm: 0.5 },
              label: '防撞块突出厚度',
              value: null,
              unit: 'mm',
              confidence: 'pending_scale_read',
              checklistFieldKey: 'bay.bumperDepthMm',
              createdAtMs: t0 + 40_000,
            },
          ],
          orderIndex: 1,
        },
      },
    };

    const plan = buildExportPathPlan(manifest, 480);
    // 有图钉/尺寸线的 HEIC 主目录烘焙为 jpg，_originals 保留原扩展名 heic
    expect(plan.mediaExportedPaths.m1).toBe('01_1号冷库月台_满载/001_140512_全景.jpg');
    expect(plan.mediaOriginalBackupPaths.m1).toBe('_originals/01_1号冷库月台_满载__001_140512_全景.heic');
    expect(plan.mediaExportedPaths.m2).toBe('01_1号冷库月台_满载/002_140538_#1_特写_待看尺读数_风险.jpg');
    expect(plan.recordingExportedPaths.r1).toBe('recordings/20261225_140500_现场走场全程_30m00s.m4a');

    const md = generateIndexMarkdown(manifest, { timezoneOffsetMin: 480 });
    expect(md).toContain('## 1. 项目元信息');
    expect(md).toContain('## 2. 分章节素材时间轴总表');
    expect(md).toContain('## 3. 全景图钉空间关系表');
    expect(md).toContain('## 4. 尺寸测量汇总表');
    expect(md).toContain('## 5. 风险 / 疑问 / 亮点汇总清单');
    expect(md).toContain('`00:38`');
    expect(md).toContain('bay.bumperDepthMm');
    expect(md).toContain('待看尺读数');
    expect(md).toContain('建议复核校准');
  });
});

describe('zipStoreWriter', () => {
  it('生成标准 STORE 无压缩 ZIP（含 UTF-8 中文路径与流式大条目）并拒绝路径穿越', async () => {
    expect(crc32Bytes(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);

    const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const zip = await buildZipStoreBuffer([
      { path: '2026-12-25_月台调研/INDEX.md', data: '# 标题\n内容' },
      { path: '2026-12-25_月台调研/_originals/原图.bin', data: bytesToSliceable(payload) },
    ]);

    const view = new DataView(zip.buffer);
    // Local file header signature PK\x03\x04
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    // UTF-8 flag bit 11 set, compression method = 0 (STORE)
    expect(view.getUint16(6, true)).toBe(0x0800);
    expect(view.getUint16(8, true)).toBe(0);
    // End of central directory signature PK\x05\x06 at tail - 22
    expect(view.getUint32(zip.byteLength - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.byteLength - 12, true)).toBe(2); // 2 entries

    await expect(
      buildZipStoreBuffer([{ path: '../evil.txt', data: 'bad' }]),
    ).rejects.toThrow(/Invalid ZIP entry path/);
  });
});

describe('annotator', () => {
  it('严守长边 <= 2560 与 WebKit 单 Canvas 16,777,216 px 面积上限', () => {
    const standard = computeWorkingDimensions(4032, 3024);
    expect(standard.width).toBe(2560);
    expect(standard.height).toBe(1920);
    expect(standard.width * standard.height).toBeLessThanOrEqual(WEBKIT_MAX_CANVAS_AREA);

    // 模拟超大方形图在自定义更大 maxLongEdge 时仍受 WebKit 面积上限保护
    const huge = computeWorkingDimensions(8000, 8000, 6000);
    expect(huge.width * huge.height).toBeLessThanOrEqual(WEBKIT_MAX_CANVAS_AREA);
  });

  it('在 Canvas2D 契约上正确绘制尺寸标线与编号图钉', () => {
    const fillText = vi.fn();
    const mockCtx: Canvas2DLike = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arc: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      fillText,
      strokeText: vi.fn(),
      measureText: vi.fn(() => ({ width: 80 })),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
    };

    renderAnnotationsToCanvas(mockCtx, 1280, 960, {
      pins: [
        { id: 'p1', number: 1, xNorm: 0.3, yNorm: 0.4, tags: ['risk'], mediaIds: [] },
        { id: 'p2', number: 2, xNorm: 0.7, yNorm: 0.6, tags: [], mediaIds: [] },
      ],
      dimensions: [
        {
          id: 'd1',
          p1: { xNorm: 0.1, yNorm: 0.5 },
          p2: { xNorm: 0.9, yNorm: 0.5 },
          label: '门框净宽',
          value: 2450,
          unit: 'mm',
          confidence: 'measured',
          createdAtMs: 0,
        },
        {
          id: 'd2',
          p1: { xNorm: 0.2, yNorm: 0.2 },
          p2: { xNorm: 0.4, yNorm: 0.2 },
          value: null,
          unit: 'mm',
          confidence: 'pending_scale_read',
          createdAtMs: 0,
        },
      ],
    });

    expect(formatDimensionPillLabel({
      id: 'd3',
      p1: { xNorm: 0, yNorm: 0 },
      p2: { xNorm: 1, yNorm: 1 },
      value: 120,
      unit: 'cm',
      confidence: 'estimated',
      createdAtMs: 0,
    })).toBe('120 cm (估)');

    const renderedTexts = fillText.mock.calls.map((c) => c[0]);
    expect(renderedTexts).toContain('门框净宽 2450 mm');
    expect(renderedTexts).toContain('待看尺读数');
    expect(renderedTexts).toContain('#1');
    expect(renderedTexts).toContain('#2');
  });
});
