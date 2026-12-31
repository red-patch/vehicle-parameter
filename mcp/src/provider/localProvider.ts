import { createHash, randomBytes } from 'node:crypto';
import {
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    statSync,
} from 'node:fs';
import {
    appendFile,
    mkdir,
    open,
    readFile,
    rename,
    unlink,
    writeFile,
} from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { AssetFileFormat, AssetFileInfo, AssetMetaMap } from '../../../src/utils/assetManager';
import {
    DEFAULT_FACET_VOCAB,
    EMPTY_FACET_VALUES,
    FACET_VALUES_FILE,
    FACET_VOCAB_FILE,
    type FacetValues,
    type FacetVocab,
} from '../../../src/utils/assetFacetsPure';
import type { HistoryIndexMap, HistorySnapshotEntry } from '../../../src/utils/assetHistory';
import { computeParamsContentHash } from '../../../src/utils/assetIdentity';
import { getAssetBaseName } from '../../../src/utils/assetNaming';
import {
    ANNOUNCEMENT_DIR_NAME,
    parseAnnouncementBaseName,
    validateAnnouncementRecord,
    type AnnouncementInfo,
    type AnnouncementRecord,
} from '../../../src/utils/announcementPure';
import { normalizeOtherParams } from '../../../src/utils/announcementParamParse';
import {
    BID_FIELD_MAPPINGS_FILE,
    createDefaultBidScheme,
    normalizeBidMappingsConfig,
    type BidMappingScheme,
} from '../../../src/utils/bidFieldMappingPure';
import type { CustomFieldsConfig, FieldGroupConfigItem, FieldSourceRule } from '../../../src/utils/fieldLists';
import {
    REGULATION_DIR_NAME,
    type RegulationRecord,
    type RegulationSidecar,
} from '../../../src/utils/regulationTypes';
import type { VehicleParameter } from '../../../src/types';
import { CARGO_BOX_SCHEMA_VERSION, type CargoProject, type CargoScheme } from '../../../src/utils/cargoBox/types';
import {
    isPresetLabId,
    isSafeAnnouncementJson,
    isSafeAssetFileName,
    isSafeHistoryRelPath,
    isSafeLabId,
    isSafeSnapshotId,
    type AdasScenarioEntry,
    type CargoWorkspaceData,
    type FacetsPayload,
    type LabWriteMeta,
    type LibraryInfo,
    type LocalGovernanceStorage,
    type RegulationListPayload,
    type TagsPayload,
    type VpwDataProvider,
    type VpwLabProvider,
} from './types';

const CARGO_BOX_SUBDIR = 'cargo-box';
const ADAS_SCENARIOS_SUBDIR = 'adas-scenarios';
const LAB_TRASH_DIR = '.trash';

const ANNOUNCE_NAME_KEYS = ['公告号', '产品号', '产品ID', '公告产品号', '产品编号'] as const;
const LOCK_FILE = '_vpw_mcp_write.lock';
const AGENT_OPS_DIR = '_agent_ops';
const AGENT_AUDIT_FILE = '_agent_audit.jsonl';

function isAsciiAlphanumeric(s: string): boolean {
    return /^[A-Za-z0-9]+$/.test(s);
}

function valueFilled(v: unknown): boolean {
    if (typeof v === 'string') return v.trim().length > 0;
    if (typeof v === 'number' || typeof v === 'boolean') return true;
    return false;
}

function valueAsText(v: unknown): string | null {
    if (typeof v === 'string') {
        const t = v.trim();
        return t || null;
    }
    if (typeof v === 'number') return String(v);
    return null;
}

/** 与 Rust `assets.rs::scan_one` 完全同口径的轻量扫描提取 */
function scanAssetFile(filePath: string, fileName: string): AssetFileInfo | null {
    try {
        const raw = readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<AssetFileFormat>;
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.parameters)) {
            return null;
        }
        const params = parsed.parameters as VehicleParameter[];

        let filled = 0;
        const announceNos: string[] = [];
        let vehicleModel: string | null = null;
        let hasAdmissionInfo = false;
        let approvalStatus: string | null = null;
        let mfrBuild: string | null = null;
        let mfrDeclare: string | null = null;
        let mfrCompany: string | null = null;
        let batteryPkg: string | null = null;
        let batteryCell: string | null = null;
        let capacityRaw: string | null = null;
        let admissionLevelRaw: string | null = null;
        const admissionNos: string[] = [];
        let modelYearRaw: string | null = null;
        let vehicleFamilyRaw: string | null = null;

        for (const p of params) {
            if (valueFilled(p.value)) filled += 1;
            if (!hasAdmissionInfo && typeof p.group === 'string' && p.group.includes('准入')) {
                hasAdmissionInfo = true;
            }
            const name = typeof p.name === 'string' ? p.name : '';
            if (!name) continue;

            if (approvalStatus === null && name === '审批状态' && typeof p.value === 'string') {
                const t = p.value.trim();
                if (t) approvalStatus = t;
            }

            if (ANNOUNCE_NAME_KEYS.some(k => name === k || name.includes(k))) {
                if (typeof p.value === 'string') {
                    const t = p.value.trim();
                    if (t && isAsciiAlphanumeric(t) && !announceNos.includes(t)) {
                        announceNos.push(t);
                    }
                }
            }

            if (name === '车辆型号' && vehicleModel === null && typeof p.value === 'string') {
                const t = p.value.trim();
                if (t) vehicleModel = t;
            }

            if (mfrBuild === null && name === '整车生产企业') mfrBuild = valueAsText(p.value);
            else if (mfrDeclare === null && name === '公告申报企业') mfrDeclare = valueAsText(p.value);
            else if (mfrCompany === null && name === '企业名称') mfrCompany = valueAsText(p.value);

            if (batteryPkg === null && name === '动力电池包厂商') batteryPkg = valueAsText(p.value);
            else if (batteryCell === null && name === '动力电池单体生产企业') batteryCell = valueAsText(p.value);

            if (capacityRaw === null && name.includes('动力电池包电量')) {
                capacityRaw = valueAsText(p.value);
            }
            if (admissionLevelRaw === null && name === '产品等级标准') {
                admissionLevelRaw = valueAsText(p.value);
            }
            if (name.includes('准入编号')) {
                const t = valueAsText(p.value);
                if (t && !admissionNos.includes(t)) admissionNos.push(t);
            }
            if (modelYearRaw === null && (name === '年款' || name === '车型年款' || name === '年款/版本')) {
                modelYearRaw = valueAsText(p.value);
            }
            if (vehicleFamilyRaw === null && name === '车型族群') {
                vehicleFamilyRaw = valueAsText(p.value);
            }
        }

        const contentHash = computeParamsContentHash(params);
        const productName = typeof parsed.productName === 'string' && parsed.productName
            ? parsed.productName
            : getAssetBaseName(fileName);

        return {
            fileName,
            productName,
            updatedAt: (typeof parsed.updatedAt === 'string' && parsed.updatedAt)
                || (typeof parsed.createdAt === 'string' && parsed.createdAt)
                || null,
            totalParams: params.length,
            filledParams: filled,
            announceNos,
            vehicleModel,
            hasAdmissionInfo,
            approvalStatus,
            manufacturerRaw: mfrBuild ?? mfrDeclare ?? mfrCompany,
            batteryBrandRaw: batteryPkg ?? batteryCell,
            capacityRaw,
            admissionLevelRaw,
            admissionNos,
            modelYearRaw,
            vehicleFamilyRaw,
            contentHash,
            variant: typeof parsed.variant === 'string' && parsed.variant.trim() ? parsed.variant.trim() : null,
            revisionCount: typeof parsed.revisionCount === 'number' && parsed.revisionCount >= 1
                ? Math.floor(parsed.revisionCount)
                : 1,
            lastSource: typeof parsed.lastSource === 'string' && parsed.lastSource.trim()
                ? parsed.lastSource.trim()
                : null,
        };
    } catch {
        return null;
    }
}

export function normalizeFieldGroupsPayload(raw: unknown): FieldGroupConfigItem[] {
    if (!raw || typeof raw !== 'object') return [];
    const cfg = raw as CustomFieldsConfig;
    if (Array.isArray(cfg.groups) && cfg.groups.length > 0) {
        return cfg.groups
            .filter(g => g && typeof g.id === 'string' && typeof g.name === 'string')
            .map(g => {
                const fields = Array.from(new Set((Array.isArray(g.fields) ? g.fields : []).map(f => String(f).trim()).filter(Boolean)));
                const keep = new Set(fields);
                const required = Array.isArray(g.required)
                    ? Array.from(new Set(g.required.map(r => String(r).trim()).filter(r => r && keep.has(r))))
                    : undefined;
                let sources: Record<string, FieldSourceRule> | undefined;
                if (g.sources && typeof g.sources === 'object') {
                    const nextSources: Record<string, FieldSourceRule> = {};
                    for (const [k, rawRule] of Object.entries(g.sources as Record<string, unknown>)) {
                        if (!keep.has(k)) continue;
                        if (typeof rawRule === 'string' && rawRule.trim()) {
                            nextSources[k] = { candidates: [rawRule.trim()] };
                        } else if (rawRule && typeof rawRule === 'object' && Array.isArray((rawRule as FieldSourceRule).candidates)) {
                            const candidates = (rawRule as FieldSourceRule).candidates.map(c => String(c).trim()).filter(Boolean);
                            if (candidates.length > 0) {
                                const tpl = typeof (rawRule as FieldSourceRule).template === 'string'
                                    ? (rawRule as FieldSourceRule).template!.trim()
                                    : '';
                                nextSources[k] = tpl ? { candidates, template: tpl } : { candidates };
                            }
                        }
                    }
                    if (Object.keys(nextSources).length > 0) sources = nextSources;
                }
                return {
                    id: g.id.trim(),
                    name: g.name.trim(),
                    fields,
                    ...(sources ? { sources } : {}),
                    ...(required ? { required } : {}),
                };
            })
            .filter(g => g.id && g.name);
    }

    const legacy: FieldGroupConfigItem[] = [];
    if (Array.isArray(cfg.systemRequired)) {
        const fields = Array.from(new Set(cfg.systemRequired.map(f => String(f).trim()).filter(Boolean)));
        if (fields.length > 0) legacy.push({ id: 'system-required', name: '系统必填字段', fields });
    }
    if (Array.isArray(cfg.qualityCheck)) {
        const fields = Array.from(new Set(cfg.qualityCheck.map(f => String(f).trim()).filter(Boolean)));
        if (fields.length > 0) legacy.push({ id: 'quality-check', name: '质量验车字段', fields });
    }
    return legacy;
}

function readJsonOrNull<T>(filePath: string): T | null {
    try {
        if (!existsSync(filePath)) return null;
        return JSON.parse(readFileSync(filePath, 'utf8')) as T;
    } catch {
        return null;
    }
}

export function resolveSafeSubpath(rootDir: string, relativePath: string): string | null {
    if (!relativePath || relativePath.includes('\0') || relativePath.includes('\\')) return null;
    const absRoot = resolve(rootDir);
    const absTarget = resolve(absRoot, relativePath);
    if (absTarget === absRoot || !absTarget.startsWith(absRoot + sep)) {
        return null;
    }
    return absTarget;
}

export class LocalDiskProvider implements VpwDataProvider, LocalGovernanceStorage, VpwLabProvider {
    readonly mode = 'local' as const;
    readonly libraryPath: string;

    private assetsCache: { fingerprint: string; items: AssetFileInfo[] } | null = null;

    constructor(libraryPath: string) {
        this.libraryPath = resolve(libraryPath);
    }

    private resolveRegulationDir(): string {
        const mobileCfg = readJsonOrNull<{ regulationRoot?: unknown }>(join(this.libraryPath, '_mobile_config.json'));
        const configured = typeof mobileCfg?.regulationRoot === 'string' ? mobileCfg.regulationRoot.trim() : '';
        if (configured && existsSync(configured)) {
            return resolve(configured);
        }
        return join(this.libraryPath, REGULATION_DIR_NAME);
    }

    async getLibraryInfo(): Promise<LibraryInfo> {
        return {
            mode: 'local',
            libraryPath: this.libraryPath,
            regulationRoot: this.resolveRegulationDir(),
        };
    }

    async getDirectoryFingerprint(): Promise<string> {
        const entries = readdirSync(this.libraryPath, { withFileTypes: true });
        const tracked: string[] = [];
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            const name = entry.name;
            if (!name.endsWith('.json')) continue;
            try {
                const st = statSync(join(this.libraryPath, name));
                tracked.push(`${name}:${st.size}:${Math.floor(st.mtimeMs)}`);
            } catch {
                // 忽略瞬间并发消失文件
            }
        }
        tracked.sort();
        return createHash('sha256').update(tracked.join('|')).digest('hex').slice(0, 24);
    }

    invalidateCache(): void {
        this.assetsCache = null;
    }

    async listAssets(): Promise<AssetFileInfo[]> {
        const fp = await this.getDirectoryFingerprint();
        if (this.assetsCache && this.assetsCache.fingerprint === fp) {
            return this.assetsCache.items;
        }
        const entries = readdirSync(this.libraryPath, { withFileTypes: true });
        const items: AssetFileInfo[] = [];
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            if (!isSafeAssetFileName(entry.name)) continue;
            const info = scanAssetFile(join(this.libraryPath, entry.name), entry.name);
            if (info) items.push(info);
        }
        items.sort((a, b) => a.fileName.localeCompare(b.fileName, 'zh-Hans-CN'));
        this.assetsCache = { fingerprint: fp, items };
        return items;
    }

    async getAssetDetail(fileName: string): Promise<AssetFileFormat> {
        if (!isSafeAssetFileName(fileName)) {
            throw new Error(`非法资产文件名: ${fileName}`);
        }
        const fullPath = join(this.libraryPath, fileName);
        if (!existsSync(fullPath)) {
            throw new Error(`资产文件不存在: ${fileName}`);
        }
        const raw = await readFile(fullPath, 'utf8');
        const parsed = JSON.parse(raw) as AssetFileFormat;
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.parameters)) {
            throw new Error(`资产文件格式无效: ${fileName}`);
        }
        return parsed;
    }

    async getAssetHistory(fileName: string): Promise<HistorySnapshotEntry[]> {
        if (!isSafeAssetFileName(fileName)) {
            throw new Error(`非法资产文件名: ${fileName}`);
        }
        const indexPath = join(this.libraryPath, '_history', '_index.json');
        const index = readJsonOrNull<HistoryIndexMap>(indexPath);
        if (!index || typeof index !== 'object') return [];
        const list = index[fileName];
        return Array.isArray(list) ? list : [];
    }

    async getAssetHistorySnapshot(fileName: string, snapshotId: string): Promise<AssetFileFormat> {
        if (!isSafeAssetFileName(fileName)) {
            throw new Error(`非法资产文件名: ${fileName}`);
        }
        if (!isSafeSnapshotId(snapshotId)) {
            throw new Error(`非法快照标识: ${snapshotId}`);
        }
        const entries = await this.getAssetHistory(fileName);
        const target = entries.find(e => e.id === snapshotId);
        if (!target || !isSafeHistoryRelPath(target.relativePath)) {
            throw new Error(`历史快照不存在: ${fileName}@${snapshotId}`);
        }
        const historyDir = join(this.libraryPath, '_history');
        const fullPath = resolveSafeSubpath(historyDir, target.relativePath);
        if (!fullPath || !existsSync(fullPath)) {
            throw new Error(`历史快照文件不存在: ${target.relativePath}`);
        }
        const parsed = JSON.parse(await readFile(fullPath, 'utf8')) as AssetFileFormat;
        if (!parsed || !Array.isArray(parsed.parameters)) {
            throw new Error(`历史快照内容无效: ${snapshotId}`);
        }
        return parsed;
    }

    async getFacets(): Promise<FacetsPayload> {
        const rawVocab = readJsonOrNull<Partial<FacetVocab>>(join(this.libraryPath, FACET_VOCAB_FILE));
        const vocab: FacetVocab = {
            manufacturer: rawVocab?.manufacturer?.length ? rawVocab.manufacturer : DEFAULT_FACET_VOCAB.manufacturer,
            batteryBrand: rawVocab?.batteryBrand?.length ? rawVocab.batteryBrand : DEFAULT_FACET_VOCAB.batteryBrand,
            vehicleFamily: rawVocab?.vehicleFamily?.length ? rawVocab.vehicleFamily : DEFAULT_FACET_VOCAB.vehicleFamily,
            admissionLevel: rawVocab?.admissionLevel?.length ? rawVocab.admissionLevel : DEFAULT_FACET_VOCAB.admissionLevel,
        };
        const rawValues = readJsonOrNull<Partial<FacetValues>>(join(this.libraryPath, FACET_VALUES_FILE));
        const values: FacetValues = {
            groupLevel: rawValues?.groupLevel && typeof rawValues.groupLevel === 'object' ? rawValues.groupLevel : {},
            assetLevel: rawValues?.assetLevel && typeof rawValues.assetLevel === 'object' ? rawValues.assetLevel : {},
        };
        return { vocab, values };
    }

    async getMeta(): Promise<AssetMetaMap> {
        const raw = readJsonOrNull<AssetMetaMap>(join(this.libraryPath, '_asset_meta.json'));
        return raw && typeof raw === 'object' ? raw : {};
    }

    async getTags(): Promise<TagsPayload> {
        const rawTags = readJsonOrNull<Record<string, string[]>>(join(this.libraryPath, '_asset_tags.json'));
        const rawGroups = readJsonOrNull<unknown>(join(this.libraryPath, 'custom_asset_tag_groups.json'));
        return {
            tags: rawTags && typeof rawTags === 'object' ? rawTags : {},
            tagGroups: rawGroups ?? {},
        };
    }

    async getFieldGroups(): Promise<FieldGroupConfigItem[]> {
        const raw = readJsonOrNull<unknown>(join(this.libraryPath, 'custom_fields.json'));
        return normalizeFieldGroupsPayload(raw);
    }

    async getBidMappings(): Promise<BidMappingScheme[]> {
        const raw = readJsonOrNull<unknown>(join(this.libraryPath, BID_FIELD_MAPPINGS_FILE));
        const schemes = raw ? normalizeBidMappingsConfig(raw) : null;
        return schemes ?? [createDefaultBidScheme()];
    }

    async listAnnouncements(): Promise<AnnouncementInfo[]> {
        const dir = join(this.libraryPath, ANNOUNCEMENT_DIR_NAME);
        if (!existsSync(dir)) return [];
        const entries = readdirSync(dir, { withFileTypes: true });
        const jsonFiles = entries
            .filter(e => e.isFile() && isSafeAnnouncementJson(e.name))
            .map(e => e.name)
            .sort();
        const pdfSet = new Set(
            entries
                .filter(e => e.isFile() && e.name.toLowerCase().endsWith('.pdf'))
                .map(e => e.name),
        );

        const infos: AnnouncementInfo[] = [];
        const claimedPdfs = new Set<string>();
        for (const jsonName of jsonFiles) {
            const parsed = readJsonOrNull<unknown>(join(dir, jsonName));
            const record = validateAnnouncementRecord(parsed);
            if (!record) continue;
            let pdfFile = record.pdfFile;
            const sameBasePdf = `${jsonName.slice(0, -'.json'.length)}.pdf`;
            if (!pdfFile && pdfSet.has(sameBasePdf)) {
                pdfFile = sameBasePdf;
            }
            if (pdfFile) claimedPdfs.add(pdfFile);
            infos.push({
                jsonFile: jsonName,
                announceNo: record.announceNo,
                batch: record.batch || null,
                vehicleName: record.vehicleName || null,
                importedAt: record.importedAt || null,
                sourceUrl: record.sourceUrl || null,
                hasPdf: Boolean(pdfFile && pdfSet.has(pdfFile)),
                pdfFile: pdfFile && pdfSet.has(pdfFile) ? pdfFile : null,
                paramCount: record.parameters.length,
                orphan: false,
            });
        }

        const orphanPdfs = Array.from(pdfSet).filter(n => !claimedPdfs.has(n)).sort();
        for (const pdfName of orphanPdfs) {
            const parsed = parseAnnouncementBaseName(pdfName.slice(0, -'.pdf'.length));
            infos.push({
                jsonFile: '',
                announceNo: parsed.announceNo,
                batch: parsed.batch || null,
                vehicleName: parsed.vehicleName || null,
                importedAt: null,
                sourceUrl: null,
                hasPdf: true,
                pdfFile: pdfName,
                paramCount: 0,
                orphan: true,
            });
        }
        return infos;
    }

    async getAnnouncementRecord(jsonFile: string): Promise<AnnouncementRecord> {
        if (!isSafeAnnouncementJson(jsonFile)) {
            throw new Error(`非法公告记录文件名: ${jsonFile}`);
        }
        const fullPath = join(this.libraryPath, ANNOUNCEMENT_DIR_NAME, jsonFile);
        if (!existsSync(fullPath)) {
            throw new Error(`公告记录不存在: ${jsonFile}`);
        }
        const record = validateAnnouncementRecord(JSON.parse(await readFile(fullPath, 'utf8')));
        if (!record) {
            throw new Error(`公告记录格式无效: ${jsonFile}`);
        }
        return {
            ...record,
            parameters: normalizeOtherParams(record.parameters),
        };
    }

    async listRegulations(): Promise<RegulationListPayload> {
        const regDir = this.resolveRegulationDir();
        const sidecarPath = join(regDir, '_regulations.json');
        const raw = readJsonOrNull<Partial<RegulationSidecar>>(sidecarPath);
        const records: RegulationRecord[] = Array.isArray(raw?.records) ? raw.records : [];
        const sidecar: RegulationSidecar = {
            version: typeof raw?.version === 'string' ? raw.version : '1.0',
            rootPath: regDir,
            vocab: {
                levels: Array.isArray(raw?.vocab?.levels) ? raw.vocab.levels : [],
                domains: Array.isArray(raw?.vocab?.domains) ? raw.vocab.domains : [],
            },
            sites: Array.isArray(raw?.sites) ? raw.sites : [],
            records,
            ignoredFiles: Array.isArray(raw?.ignoredFiles) ? raw.ignoredFiles : [],
        };
        return {
            configured: existsSync(regDir),
            rootPath: regDir,
            sidecar,
        };
    }

    // ==================== LocalGovernanceStorage（仅治理引擎调用） ====================

    async readRawSidecar(fileName: string): Promise<string | null> {
        const safe = resolveSafeSubpath(this.libraryPath, fileName);
        if (!safe || !existsSync(safe)) return null;
        return readFile(safe, 'utf8');
    }

    async writeRawSidecarAtomic(fileName: string, content: string): Promise<void> {
        const safe = resolveSafeSubpath(this.libraryPath, fileName);
        if (!safe) throw new Error(`非法旁路文件路径: ${fileName}`);
        const tmp = `${safe}.tmp.${process.pid}.${Date.now()}`;
        await writeFile(tmp, content, 'utf8');
        try {
            await rename(tmp, safe);
        } catch (err) {
            await unlink(tmp).catch(() => undefined);
            throw err;
        }
        this.invalidateCache();
    }

    async removeSidecarIfExists(fileName: string): Promise<void> {
        const safe = resolveSafeSubpath(this.libraryPath, fileName);
        if (!safe) throw new Error(`非法旁路文件路径: ${fileName}`);
        if (existsSync(safe)) {
            await unlink(safe);
            this.invalidateCache();
        }
    }

    async acquireWriteLock(timeoutMs = 5000): Promise<() => Promise<void>> {
        const lockPath = join(this.libraryPath, LOCK_FILE);
        const deadline = Date.now() + timeoutMs;
        while (true) {
            try {
                const handle = await open(lockPath, 'wx');
                await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: Date.now() }), 'utf8');
                await handle.close();
                return async () => {
                    await unlink(lockPath).catch(() => undefined);
                };
            } catch (err: unknown) {
                const code = (err as NodeJS.ErrnoException)?.code;
                if (code !== 'EEXIST') throw err;
                // 若锁文件超过 60 秒视为僵尸锁，清理后重试
                try {
                    const st = statSync(lockPath);
                    if (Date.now() - st.mtimeMs > 60_000) {
                        await unlink(lockPath).catch(() => undefined);
                        continue;
                    }
                } catch {
                    continue;
                }
                if (Date.now() >= deadline) {
                    throw new Error('获取资产库写锁超时：可能有另一治理操作正在执行，请稍后重试。');
                }
                await new Promise(r => setTimeout(r, 80));
            }
        }
    }

    async writeAgentOpSnapshot(opId: string, payloadJson: string): Promise<string> {
        if (!isSafeSnapshotId(opId)) throw new Error(`非法操作快照 ID: ${opId}`);
        const opsDir = join(this.libraryPath, '_history', AGENT_OPS_DIR);
        mkdirSync(opsDir, { recursive: true });
        const target = join(opsDir, `${opId}.json`);
        const tmp = `${target}.tmp.${process.pid}`;
        await writeFile(tmp, payloadJson, 'utf8');
        await rename(tmp, target);
        return target;
    }

    async readAgentOpSnapshot(opId: string): Promise<string | null> {
        if (!isSafeSnapshotId(opId)) throw new Error(`非法操作快照 ID: ${opId}`);
        const opsDir = join(this.libraryPath, '_history', AGENT_OPS_DIR);
        const target = resolveSafeSubpath(opsDir, `${opId}.json`);
        if (!target || !existsSync(target)) return null;
        return readFile(target, 'utf8');
    }

    async appendAuditLog(line: string): Promise<void> {
        const histDir = join(this.libraryPath, '_history');
        await mkdir(histDir, { recursive: true });
        const logPath = join(histDir, AGENT_AUDIT_FILE);
        await appendFile(logPath, `${line.replace(/\n/g, ' ')}\n`, 'utf8');
    }

    async readAuditLogLines(): Promise<string[]> {
        const logPath = join(this.libraryPath, '_history', AGENT_AUDIT_FILE);
        if (!existsSync(logPath)) return [];
        const raw = await readFile(logPath, 'utf8');
        return raw.split('\n').map(l => l.trim()).filter(Boolean);
    }

    // ==================== B 类实验室本地磁盘读写（ADR-0007 同口径） ====================

    private async checkExpectedUpdatedAtLocal(targetPath: string, expected?: string): Promise<void> {
        if (!expected || !expected.trim() || !existsSync(targetPath)) return;
        try {
            const existing = JSON.parse(await readFile(targetPath, 'utf8')) as { updatedAt?: unknown };
            const current = typeof existing?.updatedAt === 'string' ? existing.updatedAt : '';
            if (current && current !== expected.trim()) {
                throw new Error(
                    `CONFLICT: 目标已被其他端修改（期望 updatedAt="${expected.trim()}"，当前="${current}"），请重新读取后再保存。`,
                );
            }
        } catch (err) {
            if (err instanceof Error && err.message.startsWith('CONFLICT:')) throw err;
        }
    }

    private async writeLabJsonAtomic(rootDir: string, targetPath: string, payload: unknown): Promise<void> {
        const absRoot = resolve(rootDir);
        const absTarget = resolve(targetPath);
        if (!absTarget.startsWith(absRoot + sep)) {
            throw new Error(`非法实验室写入路径: ${targetPath}`);
        }
        const dir = absTarget.slice(0, absTarget.lastIndexOf(sep));
        await mkdir(dir, { recursive: true });
        const fileName = absTarget.slice(absTarget.lastIndexOf(sep) + 1);
        // 不用前导点：兼容 Tauri v2 plugin-fs fs:scope ** 规则
        const tmpName = `__tmp_${fileName}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`;
        const tmpPath = join(dir, tmpName);
        await writeFile(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
        try {
            await rename(tmpPath, absTarget);
        } catch (err) {
            await unlink(tmpPath).catch(() => undefined);
            throw err;
        }
    }

    private async softDeleteLabTarget(rootDir: string, targetPath: string, trashLabel: string): Promise<boolean> {
        const absRoot = resolve(rootDir);
        const absTarget = resolve(targetPath);
        if (!absTarget.startsWith(absRoot + sep)) {
            throw new Error(`非法实验室删除路径: ${targetPath}`);
        }
        if (!existsSync(absTarget)) return false;
        const trashDir = join(absRoot, LAB_TRASH_DIR);
        await mkdir(trashDir, { recursive: true });
        const stamp = `${Date.now()}_${randomBytes(3).toString('hex')}`;
        const dest = join(trashDir, `${stamp}__${trashLabel}`);
        await rename(absTarget, dest);
        return true;
    }

    async loadCargoWorkspace(): Promise<CargoWorkspaceData> {
        const rootDir = join(this.libraryPath, CARGO_BOX_SUBDIR);
        if (!existsSync(rootDir)) {
            return { projects: [], schemes: [] };
        }
        const projects: CargoProject[] = [];
        const schemes: CargoScheme[] = [];
        const entries = readdirSync(rootDir, { withFileTypes: true });
        for (const entry of entries) {
            if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('__tmp_')) {
                continue;
            }
            const projDir = join(rootDir, entry.name);
            const projFile = join(projDir, 'project.json');
            if (existsSync(projFile)) {
                try {
                    const p = JSON.parse(await readFile(projFile, 'utf8')) as Partial<CargoProject>;
                    if (p?.schemaVersion === CARGO_BOX_SCHEMA_VERSION && typeof p.id === 'string' && p.id.trim()) {
                        projects.push(p as CargoProject);
                    }
                } catch {
                    // 跳过损坏文件
                }
            }
            const schemesDir = join(projDir, 'schemes');
            if (!existsSync(schemesDir)) continue;
            for (const se of readdirSync(schemesDir, { withFileTypes: true })) {
                if (!se.isFile() || se.name.startsWith('.') || se.name.startsWith('__tmp_') || !se.name.endsWith('.json')) {
                    continue;
                }
                const sf = join(schemesDir, se.name);
                try {
                    const s = JSON.parse(await readFile(sf, 'utf8')) as Partial<CargoScheme>;
                    if (s?.schemaVersion === CARGO_BOX_SCHEMA_VERSION && typeof s.id === 'string' && s.id.trim()) {
                        schemes.push(s as CargoScheme);
                    }
                } catch {
                    // 跳过损坏文件
                }
            }
        }
        projects.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        schemes.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        return { projects, schemes };
    }

    async saveCargoProject(project: CargoProject, meta?: LabWriteMeta): Promise<CargoProject> {
        if (!isSafeLabId(project.id)) {
            throw new Error(`非法货箱项目 ID: "${project.id}"`);
        }
        const rootDir = join(this.libraryPath, CARGO_BOX_SUBDIR);
        const projDir = join(rootDir, project.id);
        const target = join(projDir, 'project.json');
        await this.checkExpectedUpdatedAtLocal(target, meta?.expectedUpdatedAt);
        const stamped: CargoProject = {
            ...project,
            schemaVersion: CARGO_BOX_SCHEMA_VERSION,
            id: project.id,
            updatedAt: new Date().toISOString(),
        };
        await mkdir(join(projDir, 'schemes'), { recursive: true });
        await this.writeLabJsonAtomic(rootDir, target, stamped);
        return stamped;
    }

    async saveCargoScheme(scheme: CargoScheme, meta?: LabWriteMeta): Promise<CargoScheme> {
        if (!isSafeLabId(scheme.projectId) || !isSafeLabId(scheme.id)) {
            throw new Error(`非法货箱项目或方案 ID: "${scheme.projectId}/${scheme.id}"`);
        }
        const rootDir = join(this.libraryPath, CARGO_BOX_SUBDIR);
        const target = join(rootDir, scheme.projectId, 'schemes', `${scheme.id}.json`);
        await this.checkExpectedUpdatedAtLocal(target, meta?.expectedUpdatedAt);
        const stamped: CargoScheme = {
            ...scheme,
            schemaVersion: CARGO_BOX_SCHEMA_VERSION,
            projectId: scheme.projectId,
            id: scheme.id,
            updatedAt: new Date().toISOString(),
        };
        await this.writeLabJsonAtomic(rootDir, target, stamped);
        return stamped;
    }

    async deleteCargoScheme(projectId: string, schemeId: string): Promise<{ ok: boolean; deleted: boolean }> {
        if (!isSafeLabId(projectId) || !isSafeLabId(schemeId)) {
            throw new Error(`非法货箱项目或方案 ID: "${projectId}/${schemeId}"`);
        }
        const rootDir = join(this.libraryPath, CARGO_BOX_SUBDIR);
        const target = join(rootDir, projectId, 'schemes', `${schemeId}.json`);
        const deleted = await this.softDeleteLabTarget(rootDir, target, `${projectId}__${schemeId}.json`);
        return { ok: true, deleted };
    }

    async listAdasScenariosRaw(): Promise<AdasScenarioEntry[]> {
        const rootDir = join(this.libraryPath, ADAS_SCENARIOS_SUBDIR);
        if (!existsSync(rootDir)) return [];
        const items: AdasScenarioEntry[] = [];
        for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('__tmp_')) continue;
            if (isPresetLabId(entry.name) || !isSafeLabId(entry.name)) continue;
            const sceneDir = join(rootDir, entry.name);
            const scenePath = join(sceneDir, 'scene.json');
            if (!existsSync(scenePath)) continue;
            try {
                const parsed = JSON.parse(await readFile(scenePath, 'utf8')) as Record<string, unknown>;
                const st = statSync(scenePath);
                const assetsDir = join(sceneDir, 'assets');
                const assetFiles = existsSync(assetsDir)
                    ? readdirSync(assetsDir, { withFileTypes: true })
                        .filter(e => e.isFile() && !e.name.startsWith('.tmp.'))
                        .map(e => e.name)
                        .sort()
                    : [];
                items.push({
                    scene: parsed,
                    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : st.mtime.toISOString(),
                    assetFiles,
                });
            } catch {
                // 跳过损坏场景
            }
        }
        items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        return items;
    }

    async getAdasScenarioRaw(id: string): Promise<{ scene: Record<string, unknown>; assetFiles: string[] } | null> {
        if (isPresetLabId(id) || !isSafeLabId(id)) {
            throw new Error(`非法智驾场景 ID: "${id}"`);
        }
        const rootDir = join(this.libraryPath, ADAS_SCENARIOS_SUBDIR);
        const sceneDir = join(rootDir, id);
        const scenePath = join(sceneDir, 'scene.json');
        if (!existsSync(scenePath)) return null;
        const parsed = JSON.parse(await readFile(scenePath, 'utf8')) as Record<string, unknown>;
        const assetsDir = join(sceneDir, 'assets');
        const assetFiles = existsSync(assetsDir)
            ? readdirSync(assetsDir, { withFileTypes: true })
                .filter(e => e.isFile() && !e.name.startsWith('.tmp.'))
                .map(e => e.name)
                .sort()
            : [];
        return { scene: parsed, assetFiles };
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
        const rootDir = join(this.libraryPath, ADAS_SCENARIOS_SUBDIR);
        const target = join(rootDir, id, 'scene.json');
        await this.checkExpectedUpdatedAtLocal(target, meta?.expectedUpdatedAt);
        const stamped: Record<string, unknown> = { ...scene, id };
        await this.writeLabJsonAtomic(rootDir, target, stamped);
        return stamped;
    }

    async deleteAdasScenarioRaw(id: string): Promise<{ ok: boolean; deleted: boolean }> {
        if (isPresetLabId(id)) {
            throw new Error(`内置预设 ID "${id}" 为只读，禁止删除`);
        }
        if (!isSafeLabId(id)) {
            throw new Error(`非法智驾场景 ID: "${id}"`);
        }
        const rootDir = join(this.libraryPath, ADAS_SCENARIOS_SUBDIR);
        const target = join(rootDir, id);
        const deleted = await this.softDeleteLabTarget(rootDir, target, id);
        return { ok: true, deleted };
    }
}

export { EMPTY_FACET_VALUES };
