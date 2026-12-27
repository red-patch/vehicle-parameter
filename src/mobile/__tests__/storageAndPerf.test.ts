import { beforeEach, describe, expect, it, vi } from 'vitest';

const savedBlobs = vi.hoisted(() => new Map<string, Blob>());

vi.hoisted(() => {
    if (typeof (globalThis.localStorage as Storage | undefined)?.setItem !== 'function') {
        const mem = new Map<string, string>();
        const fake: Storage = {
            getItem: (k) => mem.get(k) ?? null,
            setItem: (k, v) => void mem.set(k, String(v)),
            removeItem: (k) => void mem.delete(k),
            clear: () => mem.clear(),
            key: (i) => Array.from(mem.keys())[i] ?? null,
            get length() {
                return mem.size;
            },
        };
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: fake });
        Object.defineProperty(window, 'localStorage', { configurable: true, writable: true, value: fake });
    }
});

vi.mock('../survey/mediaVault', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../survey/mediaVault')>();
    return {
        ...actual,
        saveMediaBlob: vi.fn(async (projectId: string, key: string, blob: Blob) => {
            savedBlobs.set(`${projectId}/${key}`, blob);
        }),
    };
});

import {
    buildZipStoreBuffer,
    FIELD_SURVEY_SCHEMA_VERSION,
    type SurveyManifestV1,
} from '../../utils/fieldSurvey';
import {
    clearMobileDetailCache,
    compareZhCN,
    fetchMobileAssetDetailCached,
    matchesLowercaseTokens,
    tokenizeSearchQuery,
} from '../searchHelpers';
import { formatStorageBytes, inspectStorageHealth } from '../storageHealth';
import { importSurveyZipPackage } from '../survey/packageImporter';
import type { MobileAssetDetail } from '../types';

describe('storageHealth', () => {
    it('正确格式化空间字节数并采集存储健康快照', async () => {
        expect(formatStorageBytes(null)).toBe('—');
        expect(formatStorageBytes(512)).toBe('512 B');
        expect(formatStorageBytes(2048)).toBe('2.0 KB');
        expect(formatStorageBytes(5 * 1024 * 1024)).toBe('5.0 MB');
        expect(formatStorageBytes(2 * 1024 * 1024 * 1024)).toBe('2.00 GB');

        const origStorage = navigator.storage;
        Object.defineProperty(navigator, 'storage', {
            configurable: true,
            value: {
                persisted: vi.fn(async () => true),
                estimate: vi.fn(async () => ({ usage: 25 * 1024 * 1024, quota: 100 * 1024 * 1024 })),
            },
        });
        try {
            const snap = await inspectStorageHealth();
            expect(snap.supported).toBe(true);
            expect(snap.persisted).toBe(true);
            expect(snap.usagePct).toBe(25);
        } finally {
            Object.defineProperty(navigator, 'storage', {
                configurable: true,
                value: origStorage,
            });
        }
    });
});

describe('searchHelpers 缓存与并发去重', () => {
    beforeEach(() => {
        clearMobileDetailCache();
    });

    it('同键并发只发一次请求，后续直接命中会话缓存', async () => {
        let calls = 0;
        const mockDetail: MobileAssetDetail = {
            productName: '测试车 A',
            parameters: [],
        };
        const fetcher = async () => {
            calls++;
            await new Promise((r) => setTimeout(r, 15));
            return mockDetail;
        };

        const [r1, r2] = await Promise.all([
            fetchMobileAssetDetailCached('a.json', { fetcher }),
            fetchMobileAssetDetailCached('a.json', { fetcher }),
        ]);
        expect(calls).toBe(1);
        expect(r1).toBe(mockDetail);
        expect(r2).toBe(mockDetail);

        const r3 = await fetchMobileAssetDetailCached('a.json', { fetcher });
        expect(calls).toBe(1);
        expect(r3).toBe(mockDetail);
    });

    it('支持预转小写多词匹配与中文排序比较器', () => {
        const tokens = tokenizeSearchQuery(' 宁德  41.86 ');
        expect(matchesLowercaseTokens('远程星享 v6e 宁德时代 41.86 kwh', tokens)).toBe(true);
        expect(matchesLowercaseTokens('远程星享 v6e 亿纬锂能 41.86 kwh', tokens)).toBe(false);
        expect(compareZhCN('a', 'b')).toBeLessThan(0);
    });
});

describe('importSurveyZipPackage 调研包恢复', () => {
    beforeEach(() => {
        savedBlobs.clear();
        window.localStorage.clear();
    });

    it('优先还原无损原片、统计轻包缺失媒体，并对同 ID 冲突自动另存不覆盖', async () => {
        const manifest: SurveyManifestV1 = {
            schemaVersion: FIELD_SURVEY_SCHEMA_VERSION,
            id: 'srv_demo',
            title: '深圳冷链调研',
            surveyDate: '2026-12-27',
            createdAtMs: 1000,
            updatedAtMs: 2000,
            subjects: [],
            inboxMediaIds: ['img_1', 'vid_1'],
            recordings: [
                {
                    id: 'rec_1',
                    originalRelPath: 'note.m4a',
                    exportedRelPath: '录音/note.m4a',
                    title: '现场录音',
                    startedAtMs: 1000,
                    endedAtMs: 5000,
                    durationSec: 4,
                    timeSource: 'quicktime',
                    needsCalibration: false,
                },
            ],
            media: {
                img_1: {
                    id: 'img_1',
                    kind: 'photo',
                    contentFingerprint: 'fp1',
                    originalRelPath: 'dock.jpg',
                    exportedRelPath: '素材/dock_带标.jpg',
                    originalBackupRelPath: '原片备份/dock.jpg',
                    capturedAtMs: 1000,
                    capturedTimeSource: 'exif',
                    role: 'overview',
                    tags: [],
                    dimensions: [],
                    orderIndex: 0,
                },
                vid_1: {
                    id: 'vid_1',
                    kind: 'video',
                    contentFingerprint: 'fp2',
                    originalRelPath: 'walk.mp4',
                    exportedRelPath: '素材/walk.mp4',
                    capturedAtMs: 1100,
                    capturedTimeSource: 'quicktime',
                    role: 'video',
                    tags: [],
                    dimensions: [],
                    orderIndex: 1,
                },
            },
        };

        const bakedBytes = new TextEncoder().encode('BAKED_IMAGE');
        const origBytes = new TextEncoder().encode('ORIGINAL_RAW');
        const audioBytes = new TextEncoder().encode('M4A_BYTES');

        const zipBytes = await buildZipStoreBuffer([
            { path: '20261227_深圳/survey_manifest.json', data: JSON.stringify(manifest) },
            { path: '20261227_深圳/素材/dock_带标.jpg', data: bakedBytes },
            { path: '20261227_深圳/原片备份/dock.jpg', data: origBytes },
            { path: '20261227_深圳/录音/note.m4a', data: audioBytes },
        ]);
        const file = new File([zipBytes as unknown as BlobPart], '20261227_深圳.vpwsurvey.zip', { type: 'application/zip' });

        // 传入已有同 ID 项目触发冲突另存
        const res = await importSurveyZipPackage(file, [manifest]);
        expect(res.renamedFromConflict).toBe(true);
        expect(res.manifest.id).not.toBe('srv_demo');
        expect(res.manifest.title).toContain('导入恢复');
        expect(res.restoredMediaCount).toBe(1);
        expect(res.restoredRecordingCount).toBe(1);
        expect(res.missingMediaCount).toBe(1);

        const restoredImg = savedBlobs.get(`${res.manifest.id}/img_1`);
        expect(restoredImg).toBeDefined();
        const restoredText = new TextDecoder('utf-8').decode(new Uint8Array(await restoredImg!.arrayBuffer()));
        expect(restoredText).toBe('ORIGINAL_RAW');
    });
});
