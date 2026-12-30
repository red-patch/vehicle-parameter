import type { VehiclePhysicsParams } from '../../components/DynamicsSelection/types';
import { useVehicleStore } from '../../store/vehicleStore';
import type { SheetData, VehicleParameter } from '../../types';
import type {
    BatteryTransferPayload,
    CargoBoxTransferPayload,
    DesignerTransferPayload,
    DockFitTransferPayload,
    DynamicsTransferPayload,
    TurningTransferPayload,
} from '../../types/moduleBridge';
import type { MobileLabId } from '../storage';
import type { MobileAssetDetail } from '../types';

export type Batch1LabId = 'dock-fit' | 'dynamics' | 'battery' | 'turning' | 'designer';
export type SupportedImportLabId = Batch1LabId | 'cargo-box' | 'adas-scenario';

function stringifyParamValue(val: unknown): string {
    if (val === null || val === undefined) return '';
    if (typeof val === 'boolean') return val ? '是' : '否';
    return String(val).trim();
}

/** 将移动端只读资产详情转换为桌面实验室通用的 SheetData 结构（零 Tauri 写操作） */
export function mobileDetailToSheetData(
    fileName: string,
    productName: string,
    detail: MobileAssetDetail,
): SheetData {
    const resolvedName = productName || detail.productName || fileName.replace(/\.json$/i, '');
    const rows: VehicleParameter[] = (detail.parameters ?? []).map((p, idx) => ({
        id: p.id || `m-${idx}`,
        group: (p.group || '基本参数').trim() || '基本参数',
        name: (p.name || '').trim(),
        value: stringifyParamValue(p.value),
        productName: resolvedName,
    }));

    return {
        fileName,
        productName: resolvedName,
        updatedAt: detail.updatedAt,
        rawHeaders: ['group', 'name', 'value'],
        data: rows,
    };
}

/** 将只读 SheetData 注入 vehicleStore.assetFiles（按 fileName 去重覆盖，供各实验室弹窗直接复用） */
export function upsertMobileAssetSheet(sheet: SheetData): void {
    const state = useVehicleStore.getState();
    const rest = state.assetFiles.filter((f) => f.fileName !== sheet.fileName);
    useVehicleStore.setState({ assetFiles: [sheet, ...rest] });
}

export interface LabTransferBuildResult {
    labId: SupportedImportLabId;
    matchedCount: number;
    dockFit?: DockFitTransferPayload;
    cargoBox?: CargoBoxTransferPayload;
    dynamics?: DynamicsTransferPayload;
    battery?: BatteryTransferPayload;
    turning?: TurningTransferPayload;
    designer?: DesignerTransferPayload;
}

/** 构建面向实验室的只读传输载荷（纯函数，按需动态加载各实验室映射器，不修改源资产） */
export async function buildLabTransferFromMobileAsset(
    labId: MobileLabId,
    fileName: string,
    productName: string,
    detail: MobileAssetDetail,
): Promise<LabTransferBuildResult | null> {
    const sheet = mobileDetailToSheetData(fileName, productName, detail);
    const displayName = productName || detail.productName || fileName.replace(/\.json$/i, '');

    if (labId === 'dock-fit') {
        const { extractDockVehicleFromAsset } = await import('../../utils/dockFit/assetBridge');
        const extracted = extractDockVehicleFromAsset(sheet, displayName);
        const dockFit: DockFitTransferPayload = {
            sourceLabel: extracted.sourceLabel,
            platformHeightMm: extracted.vehiclePatch.cargoFloorHeightMm ?? undefined,
            overallWidthMm: extracted.vehiclePatch.overallWidthMm ?? undefined,
            cargoWidthMm: extracted.vehiclePatch.rearDoorClearWidthMm ?? undefined,
            cargoLengthMm: extracted.vehiclePatch.cargoLengthMm ?? undefined,
            cargoHeightMm: extracted.vehiclePatch.cargoHeightMm ?? undefined,
            tailgateLengthMm: extracted.tailgatePatch.lengthMm ?? undefined,
            tailgateWidthMm: extracted.tailgatePatch.widthMm ?? undefined,
            tailgateRatedLoadKg: extracted.tailgatePatch.ratedLoadKg ?? undefined,
        };
        return {
            labId: 'dock-fit',
            matchedCount: extracted.matchedLabels.length,
            dockFit,
        };
    }

    if (labId === 'dynamics') {
        const { extractMeasuredPhysicsFromAsset } = await import('../../components/DynamicsSelection/engine/assetMapper');
        const measured = extractMeasuredPhysicsFromAsset(sheet);
        const physics: Partial<VehiclePhysicsParams> = {
            ...(typeof measured.curbWeightKg === 'number' ? { curbWeightKg: measured.curbWeightKg } : {}),
            ...(typeof measured.payloadKg === 'number' ? { payloadKg: measured.payloadKg } : {}),
            ...(typeof measured.wheelbaseMm === 'number' ? { wheelbaseMm: measured.wheelbaseMm } : {}),
            ...(typeof measured.cgEmptyFromFrontMm === 'number' ? { cgEmptyFromFrontMm: measured.cgEmptyFromFrontMm } : {}),
            ...(typeof measured.cgHeightEmptyMm === 'number' ? { cgHeightEmptyMm: measured.cgHeightEmptyMm } : {}),
            ...(typeof measured.payloadCgFromFrontMm === 'number' ? { payloadCgFromFrontMm: measured.payloadCgFromFrontMm } : {}),
            ...(typeof measured.payloadCgHeightMm === 'number' ? { payloadCgHeightMm: measured.payloadCgHeightMm } : {}),
            ...(measured.driveType === 'FWD' || measured.driveType === 'RWD' || measured.driveType === 'AWD'
                ? { driveType: measured.driveType }
                : {}),
            ...(typeof measured.motorPeakPowerKw === 'number' ? { motorPeakPowerKw: measured.motorPeakPowerKw } : {}),
            ...(typeof measured.motorRatedPowerKw === 'number' ? { motorRatedPowerKw: measured.motorRatedPowerKw } : {}),
            ...(typeof measured.motorPeakTorqueNm === 'number' ? { motorPeakTorqueNm: measured.motorPeakTorqueNm } : {}),
            ...(typeof measured.motorRatedTorqueNm === 'number' ? { motorRatedTorqueNm: measured.motorRatedTorqueNm } : {}),
            ...(typeof measured.motorMaxRpm === 'number' ? { motorMaxRpm: measured.motorMaxRpm } : {}),
            ...(typeof measured.gearRatio === 'number' ? { gearRatio: measured.gearRatio } : {}),
            ...(typeof measured.drivetrainEfficiency === 'number' ? { drivetrainEfficiency: measured.drivetrainEfficiency } : {}),
            ...(typeof measured.wheelRadiusMm === 'number' ? { wheelRadiusMm: measured.wheelRadiusMm } : {}),
            ...(typeof measured.rotationalMassFactor === 'number' ? { rotationalMassFactor: measured.rotationalMassFactor } : {}),
            ...(typeof measured.rollingResistance === 'number' ? { rollingResistance: measured.rollingResistance } : {}),
            ...(typeof measured.dragCoeff === 'number' ? { dragCoeff: measured.dragCoeff } : {}),
            ...(typeof measured.frontalAreaM2 === 'number' ? { frontalAreaM2: measured.frontalAreaM2 } : {}),
        };
        const keys = Object.keys(physics);
        return {
            labId: 'dynamics',
            matchedCount: keys.length,
            dynamics: {
                physics,
                sourceLabel: `车型资产 · ${displayName}`,
                importedFieldLabels: keys,
            },
        };
    }

    if (labId === 'battery') {
        const { firstNumber } = await import('../../utils/assetGeometryBridge');
        let batteryKwh: number | undefined;
        let curbWeightKg: number | undefined;
        for (const row of sheet.data) {
            const name = row.name || '';
            const raw = stringifyParamValue(row.value);
            if (!raw) continue;
            if (batteryKwh === undefined && /电池.*电量|电池容量|总电量/.test(name)) {
                const n = firstNumber(raw);
                if (n && n > 1 && n < 1000) batteryKwh = n;
            }
            if (curbWeightKg === undefined && /整备质量|空车质量/.test(name)) {
                const n = firstNumber(raw);
                if (n && n > 100 && n < 35000) curbWeightKg = n;
            }
        }
        const matchedCount = Number(batteryKwh !== undefined) + Number(curbWeightKg !== undefined);
        return {
            labId: 'battery',
            matchedCount,
            battery: {
                sourceLabel: `车型资产 · ${displayName}`,
                batteryKwh,
                curbWeightKg,
                lvDevices: [],
            },
        };
    }

    if (labId === 'turning') {
        const { extractTurningConfigFromAsset } = await import('../../utils/assetGeometryBridge');
        const extracted = extractTurningConfigFromAsset(sheet, { productName: displayName });
        const turning: TurningTransferPayload = {
            name: displayName,
            wheelbaseM: extracted.input.wheelbaseM,
            trackWidthM: extracted.input.frontTrackM,
            frontOverhangM: extracted.input.frontOverhangM,
            rearOverhangM: extracted.input.rearOverhangM,
            bodyWidthM: extracted.input.bodyWidthM,
            tireWidthM: extracted.input.tireWidthM,
            maxSteerAngleDeg: extracted.input.frontSteerDeg,
            isFourWheelSteer: extracted.input.steeringArch !== '2ws',
        };
        return {
            labId: 'turning',
            matchedCount: extracted.matchedCount,
            turning,
        };
    }

    if (labId === 'designer') {
        const { extractDesignerParamsFromAsset } = await import('../../components/VehicleDesigner/engine/assetBridge');
        const extracted = extractDesignerParamsFromAsset(sheet);
        return {
            labId: 'designer',
            matchedCount: extracted.matchedFields.length,
            designer: {
                mode: 'patch',
                patch: extracted.patch,
                sourceLabel: `车型资产 · ${displayName}`,
            },
        };
    }

    if (labId === 'adas-scenario') {
        return {
            labId: 'adas-scenario',
            matchedCount: sheet.data.length,
        };
    }

    if (labId === 'cargo-box') {
        const { extractCargoTransferFromAsset } = await import('../../utils/cargoBox/bridge');
        const extracted = extractCargoTransferFromAsset(sheet, displayName);
        return {
            labId: 'cargo-box',
            matchedCount: extracted.mapped.length,
            cargoBox: extracted.payload,
        };
    }

    return null;
}

/** 写入 vehicleStore 只读内存列表并触发对应实验室的待消费传输信号 */
export async function dispatchMobileAssetToLab(
    labId: MobileLabId,
    fileName: string,
    productName: string,
    detail: MobileAssetDetail,
): Promise<LabTransferBuildResult | null> {
    const sheet = mobileDetailToSheetData(fileName, productName, detail);
    upsertMobileAssetSheet(sheet);

    const built = await buildLabTransferFromMobileAsset(labId, fileName, productName, detail);
    if (!built) return null;

    const store = useVehicleStore.getState();
    if (built.labId === 'dock-fit' && built.dockFit) {
        store.setPendingDockFitTransfer(built.dockFit);
    } else if (built.labId === 'dynamics' && built.dynamics) {
        store.setPendingDynamicsTransfer(built.dynamics);
    } else if (built.labId === 'battery' && built.battery) {
        store.setPendingBatteryTransfer(built.battery);
    } else if (built.labId === 'turning' && built.turning) {
        store.setPendingTurningTransfer(built.turning);
    } else if (built.labId === 'designer' && built.designer) {
        store.setPendingDesignerTransfer(built.designer);
    } else if (built.labId === 'cargo-box' && built.cargoBox) {
        store.setPendingCargoBoxTransfer(built.cargoBox);
    }
    return built;
}
