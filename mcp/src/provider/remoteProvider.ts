import type { AssetFileFormat, AssetFileInfo, AssetMetaMap } from '../../../src/utils/assetManager';
import {
    DEFAULT_FACET_VOCAB,
    type FacetValues,
    type FacetVocab,
} from '../../../src/utils/assetFacetsPure';
import type { HistorySnapshotEntry } from '../../../src/utils/assetHistory';
import type { AnnouncementInfo, AnnouncementRecord } from '../../../src/utils/announcementPure';
import { normalizeOtherParams } from '../../../src/utils/announcementParamParse';
import {
    createDefaultBidScheme,
    normalizeBidMappingsConfig,
    type BidMappingScheme,
} from '../../../src/utils/bidFieldMappingPure';
import type { FieldGroupConfigItem } from '../../../src/utils/fieldLists';
import type { RegulationSidecar } from '../../../src/utils/regulationTypes';
import type { CargoProject, CargoScheme } from '../../../src/utils/cargoBox/types';
import { normalizeFieldGroupsPayload } from './localProvider';
import {
    isPresetLabId,
    isSafeAnnouncementJson,
    isSafeAssetFileName,
    isSafeLabId,
    isSafeSnapshotId,
    type AdasScenarioEntry,
    type CargoWorkspaceData,
    type FacetsPayload,
    type LabWriteMeta,
    type LibraryInfo,
    type RegulationListPayload,
    type TagsPayload,
    type VpwDataProvider,
    type VpwLabProvider,
} from './types';

export interface RemoteProviderOptions {
    baseUrl: string;
    token: string;
    timeoutMs?: number;
}

/**
 * 远程数据访问器：对接 VPW 桌面端 `mobile.rs` HTTP 服务或自建中继隧道。
 * 鉴权使用 `Authorization: Bearer <token>`，支持 ETag / If-None-Match 304 缓存。
 * A 类主数据（VpwDataProvider）严格只读（ADR-0004）；
 * B 类设计与仿真方案（VpwLabProvider）遵循 ADR-0007 受控写回（X-VPW-Client: 1 + 乐观锁）。
 */
export class RemoteHttpProvider implements VpwDataProvider, VpwLabProvider {
    readonly mode = 'remote' as const;
    private readonly baseUrl: string;
    private readonly token: string;
    private readonly timeoutMs: number;
    private readonly etagCache = new Map<string, { etag: string; data: unknown }>();

    constructor(options: RemoteProviderOptions) {
        const cleaned = options.baseUrl.trim().replace(/\/+$/, '');
        if (!cleaned) {
            throw new Error('远程模式必须提供 --url 或 VPW_REMOTE_URL');
        }
        const token = options.token.trim();
        if (!token) {
            throw new Error('远程模式必须提供 --token 或 VPW_REMOTE_TOKEN');
        }
        this.baseUrl = cleaned;
        this.token = token;
        this.timeoutMs = options.timeoutMs ?? 15_000;
    }

    private async fetchJson<T>(relativePath: string): Promise<T> {
        const url = `${this.baseUrl}${relativePath.startsWith('/') ? relativePath : `/${relativePath}`}`;
        const cached = this.etagCache.get(relativePath);
        const headers: Record<string, string> = {
            Authorization: `Bearer ${this.token}`,
            Accept: 'application/json',
        };
        if (cached?.etag) {
            headers['If-None-Match'] = cached.etag;
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        let res: Response;
        try {
            res = await fetch(url, {
                method: 'GET',
                headers,
                signal: controller.signal,
            });
        } catch (err) {
            clearTimeout(timer);
            const msg = err instanceof Error ? err.message : String(err);
            throw new Error(`无法连接 VPW 远程服务 (${this.baseUrl}): ${msg}`);
        }
        clearTimeout(timer);

        if (res.status === 304 && cached) {
            return cached.data as T;
        }

        if (res.ok) {
            const data = (await res.json()) as T;
            const etag = res.headers.get('etag');
            if (etag) {
                this.etagCache.set(relativePath, { etag, data });
            }
            return data;
        }

        let detail = '';
        try {
            const ct = res.headers.get('content-type') ?? '';
            if (ct.includes('application/json')) {
                const payload = (await res.json()) as { error?: string; message?: string };
                detail = payload.error || payload.message || '';
            }
        } catch {
            // 忽略非 JSON 错误体
        }

        if (res.status === 401) {
            throw new Error(`远程鉴权失败（401）：${detail || '设备 token 无效或已被桌面端撤销'}`);
        }
        if (res.status === 502 || res.status === 504) {
            throw new Error(`VPW 桌面端当前不在线（${res.status}）：${detail || '请确认桌面端与中继保持连接'}`);
        }
        if (res.status === 503) {
            throw new Error(`VPW 远程服务暂不可用（503）：${detail || '桌面端可能已暂停开放或未设置资产库'}`);
        }
        throw new Error(`远程请求失败（HTTP ${res.status} ${relativePath}）${detail ? `: ${detail}` : ''}`);
    }

    private async requestLabWrite<T>(
        method: 'PUT' | 'DELETE',
        relativePath: string,
        body: unknown | undefined,
        meta: LabWriteMeta | undefined,
        invalidatePaths: string[],
    ): Promise<T> {
        const path = relativePath.startsWith('/') ? relativePath : `/${relativePath}`;
        const url = `${this.baseUrl}${path}`;
        const headers: Record<string, string> = {
            Authorization: `Bearer ${this.token}`,
            Accept: 'application/json',
            'X-VPW-Client': '1',
        };
        if (meta?.expectedUpdatedAt?.trim()) {
            headers['X-VPW-Expected-Updated-At'] = meta.expectedUpdatedAt.trim();
        }
        const init: RequestInit = {
            method,
            headers,
        };
        if (method === 'PUT' && body !== undefined) {
            headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body);
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        init.signal = controller.signal;
        let res: Response;
        try {
            res = await fetch(url, init);
        } catch (err) {
            clearTimeout(timer);
            const msg = err instanceof Error ? err.message : String(err);
            throw new Error(`无法连接 VPW 远程服务 (${this.baseUrl}): ${msg}`);
        }
        clearTimeout(timer);

        if (res.ok) {
            for (const p of invalidatePaths) {
                this.etagCache.delete(p);
            }
            return (await res.json()) as T;
        }

        let detail = '';
        let serverUpdatedAt = '';
        try {
            const ct = res.headers.get('content-type') ?? '';
            if (ct.includes('application/json')) {
                const payload = (await res.json()) as { error?: string; message?: string; currentUpdatedAt?: string };
                detail = payload.error || payload.message || '';
                serverUpdatedAt = payload.currentUpdatedAt || '';
            }
        } catch {
            // 忽略非 JSON 错误体
        }

        if (res.status === 401) {
            throw new Error(`远程鉴权失败（401）：${detail || '设备 token 无效或已被桌面端撤销'}`);
        }
        if (res.status === 403) {
            throw new Error(`远程写回被拒绝（403）：${detail || '请确认桌面端设置中已开启「允许远程保存设计与仿真方案」'}`);
        }
        if (res.status === 409) {
            throw new Error(
                `CONFLICT: 远程乐观锁冲突（409）：${detail || '目标已被其他端修改'}${serverUpdatedAt ? `（当前 updatedAt=${serverUpdatedAt}）` : ''}，请重新读取后再保存。`,
            );
        }
        if (res.status === 400) {
            throw new Error(`远程参数校验失败（400）：${detail || path}`);
        }
        if (res.status === 502 || res.status === 504) {
            throw new Error(`VPW 桌面端当前不在线（${res.status}）：${detail || '请确认桌面端与中继保持连接'}`);
        }
        if (res.status === 503) {
            throw new Error(`VPW 远程服务暂不可用（503）：${detail || '桌面端可能已暂停开放或未设置资产库'}`);
        }
        throw new Error(`远程写请求失败（HTTP ${res.status} ${method} ${path}）${detail ? `: ${detail}` : ''}`);
    }

    async getLibraryInfo(): Promise<LibraryInfo> {
        return {
            mode: 'remote',
            remoteUrl: this.baseUrl,
        };
    }

    async getDirectoryFingerprint(): Promise<string> {
        const ping = await this.fetchJson<{ serverTimeMs?: number }>('/api/perf/ping');
        return `remote:${ping.serverTimeMs ?? Date.now()}`;
    }

    async listAssets(): Promise<AssetFileInfo[]> {
        const list = await this.fetchJson<AssetFileInfo[]>('/api/assets');
        return Array.isArray(list) ? list : [];
    }

    async getAssetDetail(fileName: string): Promise<AssetFileFormat> {
        if (!isSafeAssetFileName(fileName)) {
            throw new Error(`非法资产文件名: ${fileName}`);
        }
        return this.fetchJson<AssetFileFormat>(`/api/assets/${encodeURIComponent(fileName)}`);
    }

    async getAssetHistory(fileName: string): Promise<HistorySnapshotEntry[]> {
        if (!isSafeAssetFileName(fileName)) {
            throw new Error(`非法资产文件名: ${fileName}`);
        }
        const list = await this.fetchJson<HistorySnapshotEntry[]>(
            `/api/assets/${encodeURIComponent(fileName)}/history`,
        );
        return Array.isArray(list) ? list : [];
    }

    async getAssetHistorySnapshot(fileName: string, snapshotId: string): Promise<AssetFileFormat> {
        if (!isSafeAssetFileName(fileName)) {
            throw new Error(`非法资产文件名: ${fileName}`);
        }
        if (!isSafeSnapshotId(snapshotId)) {
            throw new Error(`非法快照标识: ${snapshotId}`);
        }
        return this.fetchJson<AssetFileFormat>(
            `/api/assets/${encodeURIComponent(fileName)}/history/${encodeURIComponent(snapshotId)}`,
        );
    }

    async getFacets(): Promise<FacetsPayload> {
        const raw = await this.fetchJson<{ vocab?: Partial<FacetVocab>; values?: Partial<FacetValues> }>('/api/facets');
        const vocab: FacetVocab = {
            manufacturer: raw?.vocab?.manufacturer?.length ? raw.vocab.manufacturer : DEFAULT_FACET_VOCAB.manufacturer,
            batteryBrand: raw?.vocab?.batteryBrand?.length ? raw.vocab.batteryBrand : DEFAULT_FACET_VOCAB.batteryBrand,
            vehicleFamily: raw?.vocab?.vehicleFamily?.length ? raw.vocab.vehicleFamily : DEFAULT_FACET_VOCAB.vehicleFamily,
            admissionLevel: raw?.vocab?.admissionLevel?.length ? raw.vocab.admissionLevel : DEFAULT_FACET_VOCAB.admissionLevel,
        };
        const values: FacetValues = {
            groupLevel: raw?.values?.groupLevel && typeof raw.values.groupLevel === 'object' ? raw.values.groupLevel : {},
            assetLevel: raw?.values?.assetLevel && typeof raw.values.assetLevel === 'object' ? raw.values.assetLevel : {},
        };
        return { vocab, values };
    }

    async getMeta(): Promise<AssetMetaMap> {
        const raw = await this.fetchJson<AssetMetaMap>('/api/meta');
        return raw && typeof raw === 'object' ? raw : {};
    }

    async getTags(): Promise<TagsPayload> {
        const raw = await this.fetchJson<{ tags?: Record<string, string[]>; tagGroups?: unknown }>('/api/tags');
        return {
            tags: raw?.tags && typeof raw.tags === 'object' ? raw.tags : {},
            tagGroups: raw?.tagGroups ?? {},
        };
    }

    async getFieldGroups(): Promise<FieldGroupConfigItem[]> {
        const raw = await this.fetchJson<unknown>('/api/field-groups');
        return normalizeFieldGroupsPayload(raw);
    }

    async getBidMappings(): Promise<BidMappingScheme[]> {
        const raw = await this.fetchJson<unknown>('/api/bid-mappings');
        const schemes = raw ? normalizeBidMappingsConfig(raw) : null;
        return schemes ?? [createDefaultBidScheme()];
    }

    async listAnnouncements(): Promise<AnnouncementInfo[]> {
        const list = await this.fetchJson<AnnouncementInfo[]>('/api/announcements');
        return Array.isArray(list) ? list : [];
    }

    async getAnnouncementRecord(jsonFile: string): Promise<AnnouncementRecord> {
        if (!isSafeAnnouncementJson(jsonFile)) {
            throw new Error(`非法公告记录文件名: ${jsonFile}`);
        }
        const record = await this.fetchJson<AnnouncementRecord>(
            `/api/announcements/record/${encodeURIComponent(jsonFile)}`,
        );
        return {
            ...record,
            parameters: normalizeOtherParams(Array.isArray(record.parameters) ? record.parameters : []),
        };
    }

    async listRegulations(): Promise<RegulationListPayload> {
        const raw = await this.fetchJson<{ configured?: boolean; sidecar?: Partial<RegulationSidecar> }>(
            '/api/regulations',
        );
        const s = raw?.sidecar;
        return {
            configured: Boolean(raw?.configured),
            rootPath: typeof s?.rootPath === 'string' ? s.rootPath : undefined,
            sidecar: {
                version: typeof s?.version === 'string' ? s.version : '1.0',
                rootPath: typeof s?.rootPath === 'string' ? s.rootPath : '',
                vocab: {
                    levels: Array.isArray(s?.vocab?.levels) ? s.vocab.levels : [],
                    domains: Array.isArray(s?.vocab?.domains) ? s.vocab.domains : [],
                },
                sites: Array.isArray(s?.sites) ? s.sites : [],
                records: Array.isArray(s?.records) ? s.records : [],
                ignoredFiles: Array.isArray(s?.ignoredFiles) ? s.ignoredFiles : [],
            },
        };
    }

    // ==================== B 类实验室远程受控读写（ADR-0007） ====================

    async loadCargoWorkspace(): Promise<CargoWorkspaceData> {
        this.etagCache.delete('/api/cargo-box/projects');
        const raw = await this.fetchJson<{ projects?: CargoProject[]; schemes?: CargoScheme[] }>(
            '/api/cargo-box/projects',
        );
        return {
            projects: Array.isArray(raw?.projects) ? raw.projects : [],
            schemes: Array.isArray(raw?.schemes) ? raw.schemes : [],
        };
    }

    async saveCargoProject(project: CargoProject, meta?: LabWriteMeta): Promise<CargoProject> {
        if (!isSafeLabId(project.id)) {
            throw new Error(`非法货箱项目 ID: "${project.id}"`);
        }
        return this.requestLabWrite<CargoProject>(
            'PUT',
            `/api/cargo-box/projects/${encodeURIComponent(project.id)}`,
            project,
            meta,
            ['/api/cargo-box/projects'],
        );
    }

    async saveCargoScheme(scheme: CargoScheme, meta?: LabWriteMeta): Promise<CargoScheme> {
        if (!isSafeLabId(scheme.projectId) || !isSafeLabId(scheme.id)) {
            throw new Error(`非法货箱项目或方案 ID: "${scheme.projectId}/${scheme.id}"`);
        }
        return this.requestLabWrite<CargoScheme>(
            'PUT',
            `/api/cargo-box/projects/${encodeURIComponent(scheme.projectId)}/schemes/${encodeURIComponent(scheme.id)}`,
            scheme,
            meta,
            ['/api/cargo-box/projects'],
        );
    }

    async deleteCargoScheme(projectId: string, schemeId: string): Promise<{ ok: boolean; deleted: boolean }> {
        if (!isSafeLabId(projectId) || !isSafeLabId(schemeId)) {
            throw new Error(`非法货箱项目或方案 ID: "${projectId}/${schemeId}"`);
        }
        return this.requestLabWrite<{ ok: boolean; deleted: boolean }>(
            'DELETE',
            `/api/cargo-box/projects/${encodeURIComponent(projectId)}/schemes/${encodeURIComponent(schemeId)}`,
            undefined,
            undefined,
            ['/api/cargo-box/projects'],
        );
    }

    async listAdasScenariosRaw(): Promise<AdasScenarioEntry[]> {
        this.etagCache.delete('/api/adas-scenario/scenarios');
        const list = await this.fetchJson<Array<Record<string, unknown>>>('/api/adas-scenario/scenarios');
        if (!Array.isArray(list)) return [];
        return list.map(scene => ({
            scene,
            updatedAt: typeof scene?.updatedAt === 'string' ? scene.updatedAt : null,
            assetFiles: Array.isArray(scene?.assets)
                ? (scene.assets as Array<{ fileName?: unknown }>)
                    .map(a => (typeof a?.fileName === 'string' ? a.fileName : ''))
                    .filter(Boolean)
                    .sort()
                : [],
        }));
    }

    async getAdasScenarioRaw(id: string): Promise<{ scene: Record<string, unknown>; assetFiles: string[] } | null> {
        if (isPresetLabId(id) || !isSafeLabId(id)) {
            throw new Error(`非法智驾场景 ID: "${id}"`);
        }
        const entries = await this.listAdasScenariosRaw();
        const hit = entries.find(e => e.scene?.id === id);
        return hit ? { scene: hit.scene, assetFiles: hit.assetFiles } : null;
    }

    async saveAdasScenarioRaw(
        id: string,
        scene: Record<string, unknown>,
        meta?: LabWriteMeta,
    ): Promise<Record<string, unknown>> {
        if (isPresetLabId(id)) {
            throw new Error(`内置预设 ID "${id}" 为只读，禁止写入或覆盖`);
        }
        if (!isSafeLabId(id)) {
            throw new Error(`非法智驾场景 ID: "${id}"`);
        }
        return this.requestLabWrite<Record<string, unknown>>(
            'PUT',
            `/api/adas-scenario/scenarios/${encodeURIComponent(id)}`,
            { ...scene, id },
            meta,
            ['/api/adas-scenario/scenarios'],
        );
    }

    async deleteAdasScenarioRaw(id: string): Promise<{ ok: boolean; deleted: boolean }> {
        if (isPresetLabId(id)) {
            throw new Error(`内置预设 ID "${id}" 为只读，禁止删除`);
        }
        if (!isSafeLabId(id)) {
            throw new Error(`非法智驾场景 ID: "${id}"`);
        }
        return this.requestLabWrite<{ ok: boolean; deleted: boolean }>(
            'DELETE',
            `/api/adas-scenario/scenarios/${encodeURIComponent(id)}`,
            undefined,
            undefined,
            ['/api/adas-scenario/scenarios'],
        );
    }
}
