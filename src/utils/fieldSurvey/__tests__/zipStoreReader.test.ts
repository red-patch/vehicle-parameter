import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32Bytes } from '../zipStoreWriter';
import { buildZipStoreBuffer } from '../zipStoreWriter';
import { extractZipEntryBlob, extractZipEntryText, readZipDirectory } from '../zipStoreReader';
import { blobToSliceable } from '../isoBmffReader';

function makeCustomZip(
  entries: Array<{ name: string; data: Uint8Array; method: 0 | 8 }>,
): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const cdRecords: Array<{
    nameBytes: Uint8Array;
    method: number;
    crc: number;
    compSize: number;
    uncompSize: number;
    offset: number;
  }> = [];
  let offset = 0;

  for (const e of entries) {
    const nameBytes = encoder.encode(e.name);
    const crc = crc32Bytes(e.data);
    const payload = e.method === 8 ? new Uint8Array(deflateRawSync(e.data)) : e.data;
    const lfh = new Uint8Array(30 + nameBytes.byteLength);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, e.method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.byteLength, true);
    lv.setUint32(22, e.data.byteLength, true);
    lv.setUint16(26, nameBytes.byteLength, true);
    lfh.set(nameBytes, 30);

    cdRecords.push({
      nameBytes,
      method: e.method,
      crc,
      compSize: payload.byteLength,
      uncompSize: e.data.byteLength,
      offset,
    });
    chunks.push(lfh, payload);
    offset += lfh.byteLength + payload.byteLength;
  }

  const cdOffset = offset;
  for (const r of cdRecords) {
    const cdh = new Uint8Array(46 + r.nameBytes.byteLength);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, r.method, true);
    cv.setUint32(16, r.crc, true);
    cv.setUint32(20, r.compSize, true);
    cv.setUint32(24, r.uncompSize, true);
    cv.setUint16(28, r.nameBytes.byteLength, true);
    cv.setUint32(42, r.offset, true);
    cdh.set(r.nameBytes, 46);
    chunks.push(cdh);
    offset += cdh.byteLength;
  }
  const cdSize = offset - cdOffset;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, cdRecords.length, true);
  ev.setUint16(10, cdRecords.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);
  chunks.push(eocd);
  offset += eocd.byteLength;

  const out = new Uint8Array(offset);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.byteLength;
  }
  return out;
}

describe('zipStoreReader', () => {
  it('往返解析 writeZipStoreStream 生成的多目录中文 STORE 包', async () => {
    const bin = new Uint8Array([0x01, 0x02, 0x03, 0xfe, 0xff]);
    const zipBytes = await buildZipStoreBuffer([
      { path: '20261227_冷链调研/survey_manifest.json', data: '{"ok":true}' },
      { path: '20261227_冷链调研/对象1/尾板照片.jpg', data: bin },
    ]);
    const file = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
    const entries = await readZipDirectory(blobToSliceable(file));
    expect(entries.map((e) => e.path)).toEqual([
      '20261227_冷链调研/survey_manifest.json',
      '20261227_冷链调研/对象1/尾板照片.jpg',
    ]);

    const manifestText = await extractZipEntryText(file, entries[0]);
    expect(manifestText).toBe('{"ok":true}');

    const restoredBin = new Uint8Array(await (await extractZipEntryBlob(file, entries[1], 'image/jpeg')).arrayBuffer());
    expect(Array.from(restoredBin)).toEqual([0x01, 0x02, 0x03, 0xfe, 0xff]);
  });

  it('过滤目录项与 __MACOSX/ 垃圾项，并支持 DEFLATE 条目解压', async () => {
    const textBytes = new TextEncoder().encode('hello deflate '.repeat(20));
    const zipBytes = makeCustomZip([
      { name: 'folder/', data: new Uint8Array(0), method: 0 },
      { name: '__MACOSX/._junk', data: new Uint8Array([1, 2, 3]), method: 0 },
      { name: 'folder/compressed.txt', data: textBytes, method: 8 },
    ]);
    const file = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
    const entries = await readZipDirectory(blobToSliceable(file));
    expect(entries).toHaveLength(1);
    expect(entries[0].path).toBe('folder/compressed.txt');
    const text = await extractZipEntryText(file, entries[0]);
    expect(text).toBe('hello deflate '.repeat(20));
  });

  it('拦截含 .. 的越权路径', async () => {
    const zipBytes = makeCustomZip([
      { name: '../evil.txt', data: new TextEncoder().encode('boom'), method: 0 },
    ]);
    const file = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
    await expect(readZipDirectory(blobToSliceable(file))).rejects.toThrow(/越权路径/);
  });
});
