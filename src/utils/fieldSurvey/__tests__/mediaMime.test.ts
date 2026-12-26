import { describe, expect, it } from 'vitest';
import {
  detectMimeFromMagicBytes,
  ensurePlayableBlobMime,
  inferKindHintFromVaultKey,
  inferMimeFromPath,
} from '../mediaMime';

describe('mediaMime', () => {
  it('infers mime types from file extensions', () => {
    expect(inferMimeFromPath('direct_123.m4a')).toBe('audio/mp4');
    expect(inferMimeFromPath('voice.webm')).toBe('audio/webm');
    expect(inferMimeFromPath('clip.MOV')).toBe('video/quicktime');
    expect(inferMimeFromPath('photo.jpeg')).toBe('image/jpeg');
    expect(inferMimeFromPath('noext')).toBeUndefined();
  });

  it('infers kind hints from media vault keys', () => {
    expect(inferKindHintFromVaultKey('rec_abc')).toBe('audio');
    expect(inferKindHintFromVaultKey('voc_abc')).toBe('audio');
    expect(inferKindHintFromVaultKey('vid_abc')).toBe('video');
    expect(inferKindHintFromVaultKey('img_abc')).toBe('image');
    expect(inferKindHintFromVaultKey('frm_abc')).toBe('image');
    expect(inferKindHintFromVaultKey('other')).toBeUndefined();
  });

  it('detects magic bytes across audio, video, and image containers', () => {
    const ftyp = new Uint8Array([0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41]);
    expect(detectMimeFromMagicBytes(ftyp, 'audio')).toBe('audio/mp4');
    expect(detectMimeFromMagicBytes(ftyp, 'video')).toBe('video/mp4');

    const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f]);
    expect(detectMimeFromMagicBytes(webm, 'audio')).toBe('audio/webm');
    expect(detectMimeFromMagicBytes(webm, 'video')).toBe('video/webm');

    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);
    expect(detectMimeFromMagicBytes(wav)).toBe('audio/wav');

    const ogg = new Uint8Array([0x4f, 0x67, 0x67, 0x53]);
    expect(detectMimeFromMagicBytes(ogg)).toBe('audio/ogg');

    const id3 = new Uint8Array([0x49, 0x44, 0x33, 0x03]);
    expect(detectMimeFromMagicBytes(id3)).toBe('audio/mpeg');
  });

  it('repairs empty OPFS blob MIME types and preserves valid MIME types', async () => {
    const ftyp = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]);
    const emptyTypeBlob = new Blob([ftyp], { type: '' });
    const repaired = await ensurePlayableBlobMime(emptyTypeBlob, { kindHint: 'audio' });
    expect(repaired.type).toBe('audio/mp4');
    expect(repaired.size).toBe(emptyTypeBlob.size);

    const octetBlob = new Blob([ftyp], { type: 'application/octet-stream' });
    const repairedOctet = await ensurePlayableBlobMime(octetBlob, { hintPath: 'rec.m4a' });
    expect(repairedOctet.type).toBe('audio/mp4');

    const alreadyValid = new Blob([ftyp], { type: 'audio/webm;codecs=opus' });
    const untouched = await ensurePlayableBlobMime(alreadyValid, { kindHint: 'audio' });
    expect(untouched).toBe(alreadyValid);

    const unknownFallback = await ensurePlayableBlobMime(new Blob([new Uint8Array([1, 2, 3, 4])]), {
      hintPath: 'voice_1.webm',
      kindHint: 'audio',
    });
    expect(unknownFallback.type).toBe('audio/webm');
  });
});
