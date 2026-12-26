export type MediaMimeKindHint = 'audio' | 'video' | 'image';

const EXT_TO_MIME: Record<string, string> = {
  m4a: 'audio/mp4',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'audio/webm',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  mp3: 'audio/mpeg',
  aac: 'audio/aac',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
};

export function inferMimeFromPath(pathOrName?: string): string | undefined {
  if (!pathOrName) return undefined;
  const base = pathOrName.split('/').pop() ?? pathOrName;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return undefined;
  const ext = base.slice(dot + 1).toLowerCase();
  return EXT_TO_MIME[ext];
}

export function detectMimeFromMagicBytes(
  bytes: Uint8Array,
  kindHint?: MediaMimeKindHint,
): string | undefined {
  if (bytes.length >= 8) {
    // ISO BMFF / MP4 / M4A: offset 4..7 == "ftyp"
    if (
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    ) {
      return kindHint === 'video' ? 'video/mp4' : 'audio/mp4';
    }
  }
  if (bytes.length >= 4) {
    // EBML / WebM
    if (
      bytes[0] === 0x1a &&
      bytes[1] === 0x45 &&
      bytes[2] === 0xdf &&
      bytes[3] === 0xa3
    ) {
      return kindHint === 'video' ? 'video/webm' : 'audio/webm';
    }
    // Ogg
    if (
      bytes[0] === 0x4f &&
      bytes[1] === 0x67 &&
      bytes[2] === 0x67 &&
      bytes[3] === 0x53
    ) {
      return 'audio/ogg';
    }
    // PNG
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return 'image/png';
    }
  }
  if (bytes.length >= 12) {
    // RIFF....WAVE
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x41 &&
      bytes[10] === 0x56 &&
      bytes[11] === 0x45
    ) {
      return 'audio/wav';
    }
  }
  if (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    // ID3 MP3
    return 'audio/mpeg';
  }
  if (bytes.length >= 2) {
    // JPEG SOI
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      return 'image/jpeg';
    }
    // MP3 frame sync (0xFF 0xE0+)
    if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
      return 'audio/mpeg';
    }
  }
  return undefined;
}

export function inferKindHintFromVaultKey(key: string): MediaMimeKindHint | undefined {
  if (key.startsWith('rec_') || key.startsWith('voc_')) return 'audio';
  if (key.startsWith('vid_')) return 'video';
  if (key.startsWith('img_') || key.startsWith('frm_')) return 'image';
  return undefined;
}

export async function ensurePlayableBlobMime(
  blob: Blob,
  opts?: { hintPath?: string; kindHint?: MediaMimeKindHint },
): Promise<Blob> {
  if (blob.type && blob.type !== 'application/octet-stream') {
    return blob;
  }
  let head = new Uint8Array(0);
  try {
    const buf = await blob.slice(0, 16).arrayBuffer();
    head = new Uint8Array(buf);
  } catch {
    // 读取头部失败时退回后缀/类型提示推断
  }
  const fallbackByKind =
    opts?.kindHint === 'audio'
      ? 'audio/mp4'
      : opts?.kindHint === 'video'
        ? 'video/mp4'
        : opts?.kindHint === 'image'
          ? 'image/jpeg'
          : undefined;
  const resolved =
    detectMimeFromMagicBytes(head, opts?.kindHint) ??
    inferMimeFromPath(opts?.hintPath) ??
    fallbackByKind;
  if (!resolved) return blob;
  return blob.slice(0, blob.size, resolved);
}
