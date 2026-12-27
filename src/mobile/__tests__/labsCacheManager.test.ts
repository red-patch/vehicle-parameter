import { describe, expect, it } from 'vitest';
import {
    computeCachedLabIds,
    formatBytesMB,
    type LabsManifest,
} from '../labs/labsCacheManager';

const SAMPLE_MANIFEST: LabsManifest = {
    cacheName: 'vpw-mobile-labs-test',
    totalBytes: 4 * 1024 * 1024,
    files: [
        { path: './assets/MobileLabHost-1.js', bytes: 100 },
        { path: './assets/vendor-antd-1.js', bytes: 100 },
        { path: './assets/vendor-three-1.js', bytes: 100 },
        { path: './assets/DockFitLab-1.js', bytes: 100 },
        { path: './assets/DynamicsSelection-1.js', bytes: 100 },
        { path: './assets/BatteryRangeLab-1.js', bytes: 100 },
        { path: './assets/TurningRadiusLab-1.js', bytes: 100 },
        { path: './assets/VehicleDesigner-1.js', bytes: 100 },
        { path: './assets/AdasScenarioLab-1.js', bytes: 100 },
        { path: './assets/BomCostLab-1.js', bytes: 100 },
        { path: './assets/StructureProcessLab-1.js', bytes: 100 },
    ],
};

describe('labsCacheManager', () => {
    it('缺少共享基座 chunk 时不误报任何实验室已离线', () => {
        const ids = computeCachedLabIds(
            SAMPLE_MANIFEST,
            new Set(['./assets/DynamicsSelection-1.js', './assets/MobileLabHost-1.js']),
        );
        expect(ids).toEqual([]);
    });

    it('仅缓存基座与 2D 实验室时准确命中对应项，3D 实验室缺 vendor-three 时不误报', () => {
        const ids = computeCachedLabIds(
            SAMPLE_MANIFEST,
            new Set([
                './assets/MobileLabHost-1.js',
                './assets/vendor-antd-1.js',
                './assets/DynamicsSelection-1.js',
                './assets/DockFitLab-1.js',
                './assets/VehicleDesigner-1.js',
            ]),
        );
        expect(ids).toEqual(['dynamics']);
    });

    it('补齐 vendor-three 后全部 8 个实验室均识别为已离线可用', () => {
        const allPaths = new Set(SAMPLE_MANIFEST.files.map((f) => f.path));
        const ids = computeCachedLabIds(SAMPLE_MANIFEST, allPaths);
        expect(ids).toHaveLength(8);
        expect(ids).toContain('dock-fit');
        expect(ids).toContain('designer');
        expect(ids).toContain('adas-scenario');
        expect(ids).toContain('bom');
        expect(ids).toContain('process');
    });

    it('格式化字节为 MB 文本', () => {
        expect(formatBytesMB(0)).toBe('0.0 MB');
        expect(formatBytesMB(1024 * 10)).toBe('<0.1 MB');
        expect(formatBytesMB(3.62 * 1024 * 1024)).toBe('3.6 MB');
    });
});
