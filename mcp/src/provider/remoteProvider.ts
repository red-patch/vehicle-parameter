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
import { normalizeFieldGroupsPayload } from './localProvider';
import {
    isSafeAnnouncementJson,
    isSafeAssetFileName,
    isSafeSnapshotId,
    type FacetsPayload,
    type LibraryInfo,
    type RegulationListPayload,
    type TagsPayload,
    type VpwDataProvider,
} from './types';

export interface RemoteProviderOptions {
    baseUrl: string;
    token: string;
    timeoutMs?: number;
}

/**
 * 远程只读数据访问器：对接 VPW 桌面端 `mobile.rs` HTTP 服务或自建中继隧道。
 * 鉴权使用 `Authorization: Bearer <token>`，支持 ETag / If-None-Match 304 缓存。
 * 严格只读（ADR-0004）：不提供任何写方法。
 */
export class RemoteHttpProvider implements VpwDataProvider {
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
}
