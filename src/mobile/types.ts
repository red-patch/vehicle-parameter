/** 与 Rust `assets::AssetFileInfo`（serde camelCase）对齐 */
export interface MobileAssetSummary {
    fileName: string;
    productName: string;
    updatedAt: string | null;
    totalParams: number;
    filledParams: number;
    announceNos: string[];
    vehicleModel: string | null;
    hasAdmissionInfo: boolean;
    approvalStatus: string | null;
    manufacturerRaw: string | null;
    batteryBrandRaw: string | null;
    capacityRaw: string | null;
    admissionLevelRaw: string | null;
    admissionNos: string[];
}

export interface MobileAssetParam {
    id?: string;
    group?: string;
    name: string;
    value: string | number | boolean | null | undefined;
    unit?: string;
}

export interface MobileAssetDetail {
    version?: string;
    productName?: string;
    createdAt?: string;
    updatedAt?: string;
    parameters: MobileAssetParam[];
}

export interface MobileAssetMetaEntry {
    status?: 'active' | 'superseded' | 'deprecated' | string;
    supersededBy?: string;
    note?: string;
}

export type MobileAssetMetaMap = Record<string, MobileAssetMetaEntry>;

export interface MobileTagsPayload {
    tags: Record<string, string[]>;
    tagGroups: Record<string, unknown>;
}

export interface MobileDeviceSession {
    id: string;
    name: string;
    createdAtMs: number;
    lastSeenAtMs?: number | null;
}

export interface OfflineSnapshot {
    fileName: string;
    productName: string;
    savedAtMs: number;
    detail: MobileAssetDetail;
}
