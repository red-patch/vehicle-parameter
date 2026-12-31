import { describe, expect, it } from 'vitest';
import type { SurveyManifestV1, SurveySubject } from '../../utils/fieldSurvey/types';
import {
    buildLabTransferFromMobileAsset,
    mobileDetailToSheetData,
} from '../labs/mobileAssetBridge';
import {
    extractDockFitTransferFromSurveySubject,
    shouldShowDockFitAction,
} from '../labs/surveyDockBridge';
import type { MobileAssetDetail } from '../types';

const SAMPLE_DETAIL: MobileAssetDetail = {
    productName: '远程星享 V6E 测试车',
    parameters: [
        { group: '尺寸与质量', name: '外廓尺寸长×宽×高（mm）', value: '4845×1730×1985' },
        { group: '尺寸与质量', name: '轴距（mm）', value: '3100' },
        { group: '尺寸与质量', name: '整备质量（kg）', value: '1620' },
        { group: '尺寸与质量', name: '尾门货台高度（mm）', value: '620' },
        { group: '尺寸与质量', name: '尾板规格（mm）', value: '1700*1200' },
        { group: '尺寸与质量', name: '尾板额定载荷（kg）', value: '500' },
        { group: '三电核心系统', name: '动力电池包电量（kWh）', value: '41.86' },
        { group: '三电核心系统', name: '驱动电机峰值功率（kW）', value: '70' },
        { group: '三电核心系统', name: '驱动电机峰值扭矩（N·m）', value: '220' },
    ],
};

describe('mobileAssetBridge — 移动端资产到第一批 5 实验室只读桥接', () => {
    it('正确将 MobileAssetDetail 转换为 SheetData', () => {
        const sheet = mobileDetailToSheetData('v6e.json', '远程星享 V6E', SAMPLE_DETAIL);
        expect(sheet.fileName).toBe('v6e.json');
        expect(sheet.productName).toBe('远程星享 V6E');
        expect(sheet.data).toHaveLength(SAMPLE_DETAIL.parameters.length);
        expect(sheet.data[0].productName).toBe('远程星享 V6E');
    });

    it('为第一批全部 5 个实验室生成准确的单向只读载荷', async () => {
        const dock = await buildLabTransferFromMobileAsset('dock-fit', 'v6e.json', 'V6E', SAMPLE_DETAIL);
        expect(dock?.dockFit?.platformHeightMm).toBe(620);
        expect(dock?.dockFit?.tailgateWidthMm).toBe(1700);
        expect(dock?.dockFit?.tailgateLengthMm).toBe(1200);
        expect(dock?.dockFit?.overallWidthMm).toBe(1730);

        const dyn = await buildLabTransferFromMobileAsset('dynamics', 'v6e.json', 'V6E', SAMPLE_DETAIL);
        expect(dyn?.dynamics?.physics.curbWeightKg).toBe(1620);
        expect(dyn?.dynamics?.physics.wheelbaseMm).toBe(3100);
        expect(dyn?.dynamics?.physics.motorPeakPowerKw).toBe(70);

        const bat = await buildLabTransferFromMobileAsset('battery', 'v6e.json', 'V6E', SAMPLE_DETAIL);
        expect(bat?.battery?.batteryKwh).toBe(41.86);
        expect(bat?.battery?.curbWeightKg).toBe(1620);

        const turn = await buildLabTransferFromMobileAsset('turning', 'v6e.json', 'V6E', SAMPLE_DETAIL);
        expect(turn?.turning?.wheelbaseM).toBeCloseTo(3.1);
        expect(turn?.turning?.bodyWidthM).toBeCloseTo(1.73);

        const des = await buildLabTransferFromMobileAsset('designer', 'v6e.json', 'V6E', SAMPLE_DETAIL);
        expect(des?.designer?.mode).toBe('patch');
        expect(des?.designer?.patch.wheelbase).toBe(3100);

        expect(await buildLabTransferFromMobileAsset('bom', 'v6e.json', 'V6E', SAMPLE_DETAIL)).toBeNull();
    });
});

describe('surveyDockBridge — 现场调研实测尺寸直通月台适配', () => {
    const buildProject = (): { project: SurveyManifestV1; subject: SurveySubject } => {
        const subject: SurveySubject = {
            id: 'sub-1',
            order: 1,
            name: '1号冷库月台',
            checklistTemplateId: 'dock_fit_v1',
            anchorViews: [
                {
                    id: 'av-1',
                    title: '全景',
                    mediaId: 'm-1',
                    pins: [
                        {
                            id: 'p-1',
                            number: 1,
                            xNorm: 0.5,
                            yNorm: 0.5,
                            tags: [],
                            mediaIds: ['m-2', 'm-3'],
                        },
                    ],
                },
            ],
            looseMediaIds: ['m-4'],
        };

        const project: SurveyManifestV1 = {
            schemaVersion: 1,
            id: 'proj-1',
            title: '雪峰冷链深圳调研',
            createdAtMs: 1,
            updatedAtMs: 1,
            subjects: [subject],
            inboxMediaIds: [],
            recordings: [],
            media: {
                'm-1': {
                    id: 'm-1',
                    kind: 'photo',
                    contentFingerprint: 'f1',
                    originalRelPath: '1.jpg',
                    capturedAtMs: 1,
                    capturedTimeSource: 'app_capture',
                    role: 'overview',
                    tags: [],
                    orderIndex: 0,
                    dimensions: [
                        {
                            id: 'd1',
                            p1: { xNorm: 0, yNorm: 0 },
                            p2: { xNorm: 0, yNorm: 1 },
                            value: 120,
                            unit: 'cm',
                            confidence: 'measured',
                            checklistFieldKey: 'bay.dockHeightMm',
                            createdAtMs: 1,
                        },
                    ],
                },
                'm-2': {
                    id: 'm-2',
                    kind: 'photo',
                    contentFingerprint: 'f2',
                    originalRelPath: '2.jpg',
                    capturedAtMs: 2,
                    capturedTimeSource: 'app_capture',
                    role: 'closeup',
                    tags: [],
                    orderIndex: 1,
                    dimensions: [
                        {
                            id: 'd2',
                            p1: { xNorm: 0, yNorm: 0 },
                            p2: { xNorm: 1, yNorm: 0 },
                            label: '门框净宽',
                            value: 2.35,
                            unit: 'm',
                            confidence: 'measured',
                            createdAtMs: 2,
                        },
                    ],
                },
                'm-3': {
                    id: 'm-3',
                    kind: 'photo',
                    contentFingerprint: 'f3',
                    originalRelPath: '3.jpg',
                    capturedAtMs: 3,
                    capturedTimeSource: 'app_capture',
                    role: 'closeup',
                    tags: [],
                    orderIndex: 2,
                    excluded: true,
                    dimensions: [
                        {
                            id: 'd3',
                            p1: { xNorm: 0, yNorm: 0 },
                            p2: { xNorm: 1, yNorm: 0 },
                            label: '地坑深度',
                            value: 999,
                            unit: 'mm',
                            confidence: 'measured',
                            checklistFieldKey: 'bay.underClearanceDepthMm',
                            createdAtMs: 3,
                        },
                    ],
                },
                'm-4': {
                    id: 'm-4',
                    kind: 'photo',
                    contentFingerprint: 'f4',
                    originalRelPath: '4.jpg',
                    capturedAtMs: 4,
                    capturedTimeSource: 'app_capture',
                    role: 'closeup',
                    tags: [],
                    orderIndex: 3,
                    dimensions: [
                        {
                            id: 'd4',
                            p1: { xNorm: 0, yNorm: 0 },
                            p2: { xNorm: 1, yNorm: 0 },
                            label: '避让净高',
                            value: 850,
                            unit: 'mm',
                            confidence: 'measured',
                            createdAtMs: 4,
                        },
                    ],
                },
            },
        };

        return { project, subject };
    };

    it('准确换算 mm/cm/m，按 checklistFieldKey 与中文 label 映射并排除标废媒体', () => {
        const { project, subject } = buildProject();
        expect(shouldShowDockFitAction(project, subject)).toBe(true);

        const res = extractDockFitTransferFromSurveySubject(project, subject);
        expect(res.payload.stationName).toBe('雪峰冷链深圳调研');
        expect(res.payload.bayCode).toBe('1号冷库月台');
        expect(res.payload.bayDockHeightMm).toBe(1200); // 120 cm -> 1200 mm
        expect(res.payload.bayOpeningWidthMm).toBe(2350); // 2.35 m -> 2350 mm
        expect(res.payload.bayUnderClearanceHeightMm).toBe(850); // 850 mm
        expect(res.payload.bayUnderClearanceDepthMm).toBeUndefined(); // m-3 excluded
        expect(res.matchedCount).toBe(3);
    });
});

describe('查数进入货箱与月台', () => {
    it('识别整组内尺寸，与外廓分开，厢宽不能当实测门洞', async () => {
        const detail = { parameters: [
            { name: '外廓尺寸长×宽×高（mm）', value: '4845×1730×1985' },
            { name: '货厢内部尺寸（mm）', value: '2800×1600×1320' },
        ] };
        const box = await buildLabTransferFromMobileAsset('cargo-box', 'a.json', '示例', detail);
        const dock = await buildLabTransferFromMobileAsset('dock-fit', 'a.json', '示例', detail);
        expect(box?.cargoBox).toMatchObject({
            cargoInnerLengthMm: 2800, cargoInnerWidthMm: 1600, cargoInnerHeightMm: 1320,
            standardEnvelope: { lengthMm: 4845, widthMm: 1730, heightMm: 1985 },
        });
        expect(dock?.dockFit).toMatchObject({ cargoLengthMm: 2800, cargoHeightMm: 1320, overallWidthMm: 1730 });
        expect(dock?.dockFit?.rearDoorClearWidthMm).toBeUndefined();
    });

    it('保留单独测量值，忽略多组、单位不符或顺序不明确的尺寸', async () => {
        const detail = { parameters: [
            { name: '货箱内尺寸（mm）', value: '2850x1600x1320 / 3100x1600x1400' },
            { name: '货箱内尺寸（cm）', value: '2890x1600x1320' },
            { name: '货箱内尺寸高宽长', value: '1320x1600x2800' },
            { name: '货箱内尺寸（mm）', value: '2800 * 1600 * 1320' },
            { name: '货厢内高', value: '1410' },
        ] };
        const box = await buildLabTransferFromMobileAsset('cargo-box', 'a.json', '示例', detail);
        expect(box?.cargoBox).toMatchObject({ cargoInnerLengthMm: 2800, cargoInnerWidthMm: 1600, cargoInnerHeightMm: 1410 });
    });
});
