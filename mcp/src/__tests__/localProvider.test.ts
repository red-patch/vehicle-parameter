// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverLibraryPath } from '../provider/discovery';
import { LocalDiskProvider, resolveSafeSubpath } from '../provider/localProvider';
import { isSafeAssetFileName, isSafeSnapshotId } from '../provider/types';
import { createFixtureLibrary } from './fixtures';

const tempDirs: string[] = [];

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop()!;
        rmSync(dir, { recursive: true, force: true });
    }
});

describe('LocalDiskProvider & discovery', () => {
    it('scans live assets, announcements, history and regulations accurately', async () => {
        const { root } = createFixtureLibrary();
        tempDirs.push(root);
        const provider = new LocalDiskProvider(root);

        const assets = await provider.listAssets();
        expect(assets.map(a => a.fileName)).toEqual([
            'Legacy_Old.json',
            'V6E_50_国轩.json',
            'V8E_89_宁德.json',
        ]);

        const v8e = assets.find(a => a.fileName === 'V8E_89_宁德.json')!;
        expect(v8e.manufacturerRaw).toBe('上汽大通南京分公司');
        expect(v8e.batteryBrandRaw).toBe('宁德');
        expect(v8e.vehicleModel).toBe('SH5033XXYBEV1');
        expect(v8e.hasAdmissionInfo).toBe(true);
        expect(v8e.approvalStatus).toBe('已审核');
        expect(v8e.filledParams).toBe(18);
        expect(v8e.totalParams).toBe(19);
        expect(v8e.contentHash).toMatch(/^[0-9a-f]{16}$/);

        // 缓存命中与变更自动失效
        const cached = await provider.listAssets();
        expect(cached).toBe(assets);
        writeFileSync(
            join(root, 'NewCar.json'),
            JSON.stringify({ version: '1.0', productName: '新增车', parameters: [] }),
        );
        const refreshed = await provider.listAssets();
        expect(refreshed.map(a => a.fileName)).toContain('NewCar.json');

        // 公告读取自动拆解「其它」字段并识别孤儿 PDF
        const anns = await provider.listAnnouncements();
        expect(anns.some(a => a.orphan && a.pdfFile === '孤儿车型_EQ5030XXY_第390批.pdf')).toBe(true);
        const rec389 = await provider.getAnnouncementRecord('V8E_SH5033XXYBEV1_第389批.json');
        expect(rec389.parameters.some(p => p.name === '储能装置种类/生产企业' && p.value === '磷酸铁锂蓄电池/宁德时代')).toBe(true);

        // 历史快照读取
        const hist = await provider.getAssetHistory('V8E_89_宁德.json');
        expect(hist).toHaveLength(1);
        const snap = await provider.getAssetHistorySnapshot('V8E_89_宁德.json', 'snap_001');
        expect(snap.parameters.find(p => p.name === '外形尺寸长')?.value).toBe('5480');

        // 法规读取
        const regs = await provider.listRegulations();
        expect(regs.configured).toBe(true);
        expect(regs.sidecar.records).toHaveLength(2);
    });

    it('blocks path traversal and sidecar filenames on asset/history reads', async () => {
        const { root } = createFixtureLibrary();
        tempDirs.push(root);
        const provider = new LocalDiskProvider(root);

        expect(isSafeAssetFileName('../secret.json')).toBe(false);
        expect(isSafeAssetFileName('_asset_meta.json')).toBe(false);
        expect(isSafeAssetFileName('custom_fields.json')).toBe(false);
        expect(isSafeSnapshotId('../_index.json')).toBe(false);
        expect(resolveSafeSubpath(root, '../etc/passwd')).toBeNull();

        await expect(provider.getAssetDetail('_asset_meta.json')).rejects.toThrow('非法资产文件名');
        await expect(provider.getAssetDetail('../evil.json')).rejects.toThrow('非法资产文件名');
        await expect(provider.getAssetHistorySnapshot('V8E_89_宁德.json', '../bad')).rejects.toThrow('非法快照标识');
        await expect(provider.getAnnouncementRecord('../V8E_89_宁德.json')).rejects.toThrow('非法公告记录文件名');
    });

    it('discovers library path from app_behavior.json and falls back to session.json', () => {
        const fakeAppData = mkdtempSync(join(tmpdir(), 'vpw-appdata-'));
        const libA = mkdtempSync(join(tmpdir(), 'vpw-lib-a-'));
        const libB = mkdtempSync(join(tmpdir(), 'vpw-lib-b-'));
        tempDirs.push(fakeAppData, libA, libB);

        mkdirSync(fakeAppData, { recursive: true });
        writeFileSync(join(fakeAppData, 'session.json'), JSON.stringify({ assetLibraryPath: libB }));
        expect(discoverLibraryPath({ appDataDir: fakeAppData, env: {} }).libraryPath).toBe(libB);
        expect(discoverLibraryPath({ appDataDir: fakeAppData, env: {} }).source).toBe('session');

        writeFileSync(join(fakeAppData, 'app_behavior.json'), JSON.stringify({ lastLibraryPath: libA }));
        const res = discoverLibraryPath({ appDataDir: fakeAppData, env: {} });
        expect(res.libraryPath).toBe(libA);
        expect(res.source).toBe('app_behavior');
    });
});
