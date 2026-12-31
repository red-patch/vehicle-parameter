import type { AssetFileFormat, AssetFileInfo, AssetMetaMap } from '../../../src/utils/assetManager';
import type { FacetValues, FacetVocab } from '../../../src/utils/assetFacetsPure';
import type { HistorySnapshotEntry } from '../../../src/utils/assetHistory';
import type { AnnouncementInfo, AnnouncementRecord } from '../../../src/utils/announcementPure';
import type { BidMappingScheme } from '../../../src/utils/bidFieldMappingPure';
import type { FieldGroupConfigItem } from '../../../src/utils/fieldLists';
import type { RegulationSidecar } from '../../../src/utils/regulationTypes';
import type { CargoProject, CargoScheme } from '../../../src/utils/cargoBox/types';

export interface LibraryInfo {
    mode: 'local' | 'remote';
    libraryPath?: string;
    remoteUrl?: string;
    regulationRoot?: string;
}

export interface RegulationListPayload {
    configured: boolean;
    rootPath?: string;
    sidecar: RegulationSidecar;
}

export interface TagsPayload {
    tags: Record<string, string[]>;
    tagGroups: unknown;
}

export interface FacetsPayload {
    vocab: FacetVocab;
    values: FacetValues;
}

/**
 * 统一只读数据访问契约：本地磁盘直读与远程 HTTP/中继共享同一套上层工具与领域引擎。
 * 故意不包含任何写方法，确保远程模式在类型与运行时两层均严格只读（ADR-0004）。
 */
export interface VpwDataProvider {
    readonly mode: 'local' | 'remote';
    getLibraryInfo(): Promise<LibraryInfo>;
    getDirectoryFingerprint(): Promise<string>;
    listAssets(): Promise<AssetFileInfo[]>;
    getAssetDetail(fileName: string): Promise<AssetFileFormat>;
    getAssetHistory(fileName: string): Promise<HistorySnapshotEntry[]>;
    getAssetHistorySnapshot(fileName: string, snapshotId: string): Promise<AssetFileFormat>;
    getFacets(): Promise<FacetsPayload>;
    getMeta(): Promise<AssetMetaMap>;
    getTags(): Promise<TagsPayload>;
    getFieldGroups(): Promise<FieldGroupConfigItem[]>;
    getBidMappings(): Promise<BidMappingScheme[]>;
    listAnnouncements(): Promise<AnnouncementInfo[]>;
    getAnnouncementRecord(jsonFile: string): Promise<AnnouncementRecord>;
    listRegulations(): Promise<RegulationListPayload>;
}

/**
 * B 类独立设计与仿真方案读写契约（ADR-0007）。
 * 与严格只读的 A 类主数据接口 `VpwDataProvider` 分离，
 * 远程模式下受桌面端 `allow_lab_writes` 总开关、`X-VPW-Client: 1` 头与乐观锁保护。
 */
export interface CargoWorkspaceData {
    projects: CargoProject[];
    schemes: CargoScheme[];
}

export interface LabWriteMeta {
    expectedUpdatedAt?: string;
}

export interface AdasScenarioEntry {
    scene: Record<string, unknown>;
    updatedAt: string | null;
    assetFiles: string[];
}

export interface VpwLabProvider {
    loadCargoWorkspace(): Promise<CargoWorkspaceData>;
    saveCargoProject(project: CargoProject, meta?: LabWriteMeta): Promise<CargoProject>;
    saveCargoScheme(scheme: CargoScheme, meta?: LabWriteMeta): Promise<CargoScheme>;
    deleteCargoScheme(projectId: string, schemeId: string): Promise<{ ok: boolean; deleted: boolean }>;
    listAdasScenariosRaw(): Promise<AdasScenarioEntry[]>;
    getAdasScenarioRaw(id: string): Promise<{ scene: Record<string, unknown>; assetFiles: string[] } | null>;
    saveAdasScenarioRaw(id: string, scene: Record<string, unknown>, meta?: LabWriteMeta): Promise<Record<string, unknown>>;
    deleteAdasScenarioRaw(id: string): Promise<{ ok: boolean; deleted: boolean }>;
}

/**
 * 仅本地磁盘实现的受控治理写接口（绝不出现在 RemoteHttpProvider）。
 * 只能由 GovernanceEngine 在通过提案审批、熔断与指纹检验后调用。
 */
export interface LocalGovernanceStorage {
    readonly libraryPath: string;
    readRawSidecar(fileName: string): Promise<string | null>;
    writeRawSidecarAtomic(fileName: string, content: string): Promise<void>;
    removeSidecarIfExists(fileName: string): Promise<void>;
    acquireWriteLock(timeoutMs?: number): Promise<() => Promise<void>>;
    writeAgentOpSnapshot(opId: string, payloadJson: string): Promise<string>;
    readAgentOpSnapshot(opId: string): Promise<string | null>;
    appendAuditLog(line: string): Promise<void>;
    readAuditLogLines(): Promise<string[]>;
    invalidateCache(): void;
}

// ==================== 路径与文件名防线（与 Rust mobile.rs / assets.rs 同口径） ====================

export function isSafeAssetFileName(name: string): boolean {
    return Boolean(
        name
        && name.endsWith('.json')
        && !name.startsWith('_')
        && !name.startsWith('custom_')
        && !name.includes('/')
        && !name.includes('\\')
        && !name.includes('..')
        && !name.includes('\0'),
    );
}

export function isSafeSnapshotId(id: string): boolean {
    return Boolean(
        id
        && id.length <= 128
        && !id.includes('..')
        && /^[A-Za-z0-9\-_.]+$/.test(id),
    );
}

export function isSafeHistoryRelPath(rel: string): boolean {
    if (!rel || rel.startsWith('/') || rel.startsWith('\\') || rel.includes('\\') || rel.includes('..') || rel.includes('\0')) {
        return false;
    }
    return rel.endsWith('.json');
}

export function isSafeAnnouncementJson(name: string): boolean {
    return Boolean(
        name
        && name.endsWith('.json')
        && !name.startsWith('_')
        && !name.includes('/')
        && !name.includes('\\')
        && !name.includes('..')
        && !name.includes('\0'),
    );
}

/** 与 Rust `mobile.rs::is_safe_lab_id` 同口径 */
export function isSafeLabId(id: string): boolean {
    return /^[a-zA-Z0-9_-]{1,64}$/.test(id) && !isPresetLabId(id);
}

export function isPresetLabId(id: string): boolean {
    return id.startsWith('preset-');
}
