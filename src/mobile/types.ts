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
    vehicleFamilyRaw?: string | null;
    batteryBrandRaw: string | null;
    capacityRaw: string | null;
    admissionLevelRaw: string | null;
    modelYearRaw?: string | null;
    admissionNos: string[];
    contentHash?: string | null;
    variant?: string | null;
    revisionCount?: number;
    lastSource?: string | null;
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
    variant?: string;
    revisionCount?: number;
    lastSource?: string;
    parameters: MobileAssetParam[];
}

export interface MobileAssetMetaEntry {
    status?: 'active' | 'superseded' | 'deprecated' | string;
    supersededBy?: string;
    alias?: string;
    groupName?: string;
    note?: string;
}

export type MobileAssetMetaMap = Record<string, MobileAssetMetaEntry>;

export interface MobileFacetVocabEntry {
    name: string;
    group?: string;
    aliases?: string[];
}

export interface MobileFacetsPayload {
    vocab?: {
        manufacturer?: MobileFacetVocabEntry[];
        batteryBrand?: MobileFacetVocabEntry[];
        vehicleFamily?: string[];
        admissionLevel?: string[];
    };
    values?: {
        assetLevel?: Record<string, {
            manufacturer?: string;
            vehicleFamily?: string;
            batteryBrand?: string;
            capacityKwh?: number;
            admissionLevel?: string;
            announceNos?: string[];
        }>;
        groupLevel?: Record<string, {
            manufacturer?: string;
            vehicleFamily?: string;
        }>;
    };
}

export interface MobileHistoryEntry {
    id: string;
    relativePath: string;
    capturedAt: string;
    originalUpdatedAt: string | null;
    source: string;
    sourceFile?: string;
    batchId?: string;
    note?: string;
    diffSummary?: {
        added: number;
        modified: number;
        protectedManual: number;
    };
}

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

/** 桌面端「核心字段配置组」（来自 `custom_fields.json`，手机只读过滤用） */
export interface MobileFieldGroup {
    id: string;
    name: string;
    fields: string[];
    required?: string[];
}

/** 桌面端当前「工作集」只读镜像 */
export interface MobileWorkspacePayload {
    products: string[];
    updatedAtMs: number;
}

/** 公告中心归档元信息（对齐 `announcements::AnnouncementInfo`） */
export interface MobileAnnouncementInfo {
    jsonFile: string;
    announceNo: string;
    batch: string | null;
    vehicleName: string | null;
    importedAt: string | null;
    sourceUrl: string | null;
    hasPdf: boolean;
    pdfFile: string | null;
    paramCount: number;
    orphan: boolean;
}

export interface MobileAnnouncementDetail {
    announceNo?: string;
    batch?: string;
    vehicleName?: string;
    importedAt?: string;
    pdfFile?: string;
    parameters?: Array<{ name?: string; value?: unknown; group?: string }>;
}

/** 法规标准库记录（对齐 `regulations::RegulationRecord`） */
export interface MobileRegulationRecord {
    standardNo: string;
    year: string | null;
    title: string;
    level: string;
    domains: string[];
    publishedAt: string | null;
    effectiveAt: string | null;
    status: string;
    replaces: string[];
    fileName: string | null;
    note: string;
}

export interface MobileRegulationsPayload {
    configured: boolean;
    records: MobileRegulationRecord[];
}

export interface PerfPingPayload {
    ok: boolean;
    serverTimeMs: number;
    cacheWarm: boolean;
}

export interface MobileBootstrapPayload {
    authenticated: boolean;
    device: MobileDeviceSession;
    capabilities?: {
        labWrites?: boolean;
    };
    assets: MobileAssetSummary[];
    meta: MobileAssetMetaMap;
    tags: Record<string, string[]>;
    tagGroups?: Record<string, unknown>;
    facets: MobileFacetsPayload;
    fieldGroups: MobileFieldGroup[];
    workspace: MobileWorkspacePayload;
}

export interface MobileAssetsBatchPayload {
    items: Record<string, MobileAssetDetail>;
    missing: string[];
}
