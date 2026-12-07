import { createHash, randomBytes } from 'node:crypto';
import type { AssetMetaMap } from '../../../src/utils/assetManager';
import {
    FACET_VALUES_FILE,
    FACET_VOCAB_FILE,
    setAssetFacetOverride,
    type FacetValues,
    type FacetVocab,
} from '../../../src/utils/assetFacetsPure';
import { buildDeprecateMeta, buildRestoreMeta } from '../../../src/utils/assetGovernance';
import { isSafeAssetFileName, type LocalGovernanceStorage, type VpwDataProvider } from '../provider/types';
import {
    actionTier,
    PLAN_TTL_MS,
    type GovernanceAction,
    type GovernancePolicyConfig,
} from './guard';

const META_FILE = '_asset_meta.json';
const TAGS_FILE = '_asset_tags.json';

export const DESKTOP_SYNC_NOTICE =
    '磁盘旁路文件已更新。如果 VPW 桌面端正在运行，请点击刷新资产库以同步最新标注。';

export interface ProposedChangePreview {
    targetFile: string;
    actionType: GovernanceAction['type'];
    summary: string;
    before: unknown;
    after: unknown;
}

export interface GovernancePlan {
    planId: string;
    planHash: string;
    confirmationPhrase: string;
    createdAt: string;
    expiresAtMs: number;
    fingerprint: string;
    summary: string;
    affectedAssets: string[];
    affectedSidecars: string[];
    actions: GovernanceAction[];
    previews: ProposedChangePreview[];
    requiresHumanConfirmation: true;
    humanPromptInstruction: string;
}

export interface GovernanceOpSnapshot {
    opId: string;
    planId: string;
    planHash: string;
    appliedAt: string;
    summary: string;
    actions: GovernanceAction[];
    /** sidecarFileName -> 执行前原文（null 表示此前文件不存在） */
    previousFiles: Record<string, string | null>;
}

export interface GovernanceAuditRecord {
    opId: string;
    kind: 'apply' | 'rollback';
    planId?: string;
    targetOpId?: string;
    timestamp: string;
    summary: string;
    affectedAssets: string[];
    affectedSidecars: string[];
    actionsCount: number;
}

export class GovernanceError extends Error {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.name = 'GovernanceError';
        this.code = code;
    }
}

function parseJsonObject<T extends object>(raw: string | null, fallback: T): T {
    if (!raw) return fallback;
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? (parsed as T) : fallback;
    } catch {
        return fallback;
    }
}

export class GovernanceEngine {
    private readonly provider: VpwDataProvider;
    private readonly storage: LocalGovernanceStorage;
    private readonly policy: GovernancePolicyConfig;
    private readonly pendingPlans = new Map<string, GovernancePlan>();

    constructor(
        provider: VpwDataProvider,
        storage: LocalGovernanceStorage,
        policy: GovernancePolicyConfig,
    ) {
        this.provider = provider;
        this.storage = storage;
        this.policy = policy;
    }

    getPolicy(): GovernancePolicyConfig {
        return this.policy;
    }

    private ensureEnabled(): void {
        if (!this.policy.enabled || this.provider.mode !== 'local') {
            throw new GovernanceError(
                'GOVERNANCE_DISABLED',
                '治理写能力未启用。仅限本地模式且显式传入 --allow-governance 时可用。',
            );
        }
    }

    private async checkHourlyQuota(newFilesCount: number): Promise<void> {
        const lines = await this.storage.readAuditLogLines();
        const cutoff = Date.now() - 3600_000;
        let recentCount = 0;
        for (const line of lines) {
            try {
                const entry = JSON.parse(line) as GovernanceAuditRecord;
                if (entry.kind !== 'apply') continue;
                const ts = Date.parse(entry.timestamp);
                if (!Number.isNaN(ts) && ts >= cutoff) {
                    recentCount += entry.affectedAssets?.length ?? 0;
                }
            } catch {
                // 忽略损坏日志行
            }
        }
        if (recentCount + newFilesCount > this.policy.maxFilesPerHour) {
            throw new GovernanceError(
                'HOURLY_QUOTA_EXCEEDED',
                `触发防刷熔断：近 1 小时已变更 ${recentCount} 台车型，本次再改 ${newFilesCount} 台将超过每小时上限 ${this.policy.maxFilesPerHour} 台。`,
            );
        }
    }

    private async computeMutations(actions: GovernanceAction[]): Promise<{
        previews: ProposedChangePreview[];
        affectedAssets: string[];
        affectedSidecars: string[];
        nextContents: Record<string, string>;
        previousContents: Record<string, string | null>;
    }> {
        const [assets, facetsPayload, rawMeta, rawTags, rawFacetValues, rawFacetVocab] = await Promise.all([
            this.provider.listAssets(),
            this.provider.getFacets(),
            this.storage.readRawSidecar(META_FILE),
            this.storage.readRawSidecar(TAGS_FILE),
            this.storage.readRawSidecar(FACET_VALUES_FILE),
            this.storage.readRawSidecar(FACET_VOCAB_FILE),
        ]);

        const existingAssets = new Set(assets.map(a => a.fileName));
        let metaMap: AssetMetaMap = parseJsonObject<AssetMetaMap>(rawMeta, {});
        const tagsMap: Record<string, string[]> = parseJsonObject<Record<string, string[]>>(rawTags, {});
        let facetValues: FacetValues = {
            groupLevel: {},
            assetLevel: {},
            ...parseJsonObject<Partial<FacetValues>>(rawFacetValues, {}),
        };
        const facetVocab: FacetVocab = {
            manufacturer: [...facetsPayload.vocab.manufacturer],
            batteryBrand: [...facetsPayload.vocab.batteryBrand],
            vehicleFamily: [...facetsPayload.vocab.vehicleFamily],
            admissionLevel: [...facetsPayload.vocab.admissionLevel],
        };

        const activeLiveAssets = new Set(
            assets
                .filter(a => {
                    const st = metaMap[a.fileName]?.status;
                    return st !== 'deprecated' && st !== 'superseded';
                })
                .map(a => a.fileName),
        );

        const touchedAssets = new Set<string>();
        const touchedSidecars = new Set<string>();
        const previews: ProposedChangePreview[] = [];
        const deprecatedTargets = new Set<string>();

        for (const action of actions) {
            const tier = actionTier(action);
            if (!this.policy.allowedTiers.has(tier)) {
                throw new GovernanceError(
                    'TIER_NOT_ALLOWED',
                    `操作「${action.type}」需要 ${tier} 权限，当前仅允许: ${Array.from(this.policy.allowedTiers).join(', ')}`,
                );
            }

            if (action.type !== 'add_vocab_alias') {
                if (!isSafeAssetFileName(action.fileName)) {
                    throw new GovernanceError('INVALID_FILE_NAME', `非法资产文件名: ${action.fileName}`);
                }
                if (!existingAssets.has(action.fileName)) {
                    throw new GovernanceError('ASSET_NOT_FOUND', `资产文件不存在: ${action.fileName}`);
                }
                touchedAssets.add(action.fileName);
            }

            switch (action.type) {
                case 'set_alias': {
                    touchedSidecars.add(META_FILE);
                    const prev = metaMap[action.fileName]?.alias ?? null;
                    const trimmed = action.alias?.trim() || null;
                    const cur = { ...(metaMap[action.fileName] || {}) };
                    if (trimmed) {
                        cur.alias = trimmed;
                        metaMap[action.fileName] = cur;
                    } else {
                        delete cur.alias;
                        if (Object.keys(cur).length === 0) delete metaMap[action.fileName];
                        else metaMap[action.fileName] = cur;
                    }
                    previews.push({
                        targetFile: action.fileName,
                        actionType: action.type,
                        summary: `${action.fileName} 别名: ${prev ?? '(无)'} → ${trimmed ?? '(清除)'}`,
                        before: prev,
                        after: trimmed,
                    });
                    break;
                }
                case 'add_tags': {
                    touchedSidecars.add(TAGS_FILE);
                    const prev = [...(tagsMap[action.fileName] ?? [])];
                    const next = Array.from(new Set([...prev, ...action.tags.map(t => t.trim()).filter(Boolean)]));
                    tagsMap[action.fileName] = next;
                    previews.push({
                        targetFile: action.fileName,
                        actionType: action.type,
                        summary: `${action.fileName} 新增标签: ${action.tags.join(', ')}`,
                        before: prev,
                        after: next,
                    });
                    break;
                }
                case 'remove_tags': {
                    touchedSidecars.add(TAGS_FILE);
                    const prev = [...(tagsMap[action.fileName] ?? [])];
                    const removeSet = new Set(action.tags.map(t => t.trim()));
                    const next = prev.filter(t => !removeSet.has(t));
                    if (next.length === 0) delete tagsMap[action.fileName];
                    else tagsMap[action.fileName] = next;
                    previews.push({
                        targetFile: action.fileName,
                        actionType: action.type,
                        summary: `${action.fileName} 移除标签: ${action.tags.join(', ')}`,
                        before: prev,
                        after: next,
                    });
                    break;
                }
                case 'set_facet_override': {
                    touchedSidecars.add(FACET_VALUES_FILE);
                    const prev = facetValues.assetLevel[action.fileName] ?? null;
                    facetValues = setAssetFacetOverride(facetValues, action.fileName, action.patch);
                    const after = facetValues.assetLevel[action.fileName] ?? null;
                    previews.push({
                        targetFile: action.fileName,
                        actionType: action.type,
                        summary: `${action.fileName} 受控属性覆盖更新`,
                        before: prev,
                        after,
                    });
                    break;
                }
                case 'add_vocab_alias': {
                    touchedSidecars.add(FACET_VOCAB_FILE);
                    const list = facetVocab[action.dim];
                    const canonical = action.canonicalName.trim();
                    const alias = action.alias.trim();
                    const idx = list.findIndex(e => e.name === canonical);
                    if (idx === -1) {
                        throw new GovernanceError(
                            'VOCAB_CANONICAL_NOT_FOUND',
                            `词表 ${action.dim} 中未找到规范条目「${canonical}」；请先使用现有规范名。`,
                        );
                    }
                    const entry = list[idx];
                    const prevAliases = [...(entry.aliases ?? [])];
                    const nextAliases = Array.from(new Set([...prevAliases, alias]));
                    list[idx] = { ...entry, aliases: nextAliases };
                    previews.push({
                        targetFile: FACET_VOCAB_FILE,
                        actionType: action.type,
                        summary: `词表 ${action.dim}[${canonical}] 新增别名「${alias}」`,
                        before: prevAliases,
                        after: nextAliases,
                    });
                    break;
                }
                case 'deprecate_asset': {
                    touchedSidecars.add(META_FILE);
                    const prevStatus = metaMap[action.fileName]?.status ?? 'active';
                    metaMap = buildDeprecateMeta(metaMap, [action.fileName]);
                    deprecatedTargets.add(action.fileName);
                    previews.push({
                        targetFile: action.fileName,
                        actionType: action.type,
                        summary: `${action.fileName} 软退役 (${prevStatus} → deprecated)`,
                        before: prevStatus,
                        after: 'deprecated',
                    });
                    break;
                }
                case 'restore_asset': {
                    touchedSidecars.add(META_FILE);
                    const prevStatus = metaMap[action.fileName]?.status ?? 'active';
                    metaMap = buildRestoreMeta(metaMap, [action.fileName]);
                    deprecatedTargets.delete(action.fileName);
                    previews.push({
                        targetFile: action.fileName,
                        actionType: action.type,
                        summary: `${action.fileName} 恢复为活跃 (${prevStatus} → active)`,
                        before: prevStatus,
                        after: 'active',
                    });
                    break;
                }
            }
        }

        // 防清库熔断 1：单次受影响车型总数上限
        const affectedAssets = Array.from(touchedAssets).sort();
        if (affectedAssets.length > this.policy.maxFilesPerPlan) {
            throw new GovernanceError(
                'BLAST_RADIUS_EXCEEDED',
                `触发防清库熔断：单次提案涉及 ${affectedAssets.length} 台车型，超过上限 ${this.policy.maxFilesPerPlan} 台。请拆分为小批次。`,
            );
        }

        // 防清库熔断 2：Tier 2 软退役比例上限 + 绝不允许清空整库
        if (deprecatedTargets.size > 0) {
            const maxDeprecate = Math.max(3, Math.floor(activeLiveAssets.size * this.policy.maxDeprecationFraction));
            if (deprecatedTargets.size > maxDeprecate) {
                throw new GovernanceError(
                    'DEPRECATE_FRACTION_EXCEEDED',
                    `触发防清库熔断：单次拟软退役 ${deprecatedTargets.size} 台，超过当前活跃库(${activeLiveAssets.size} 台)安全上限 ${maxDeprecate} 台。`,
                );
            }
            const remainingActive = Array.from(activeLiveAssets).filter(f => !deprecatedTargets.has(f)).length;
            if (activeLiveAssets.size > 1 && remainingActive < 1) {
                throw new GovernanceError(
                    'CANNOT_EMPTY_LIBRARY',
                    '触发防清库熔断：禁止一次性退役全部活跃车型，至少须保留 1 台活跃活体。',
                );
            }
        }

        const affectedSidecars = Array.from(touchedSidecars).sort();
        const previousContents: Record<string, string | null> = {};
        const nextContents: Record<string, string> = {};

        for (const sidecar of affectedSidecars) {
            if (sidecar === META_FILE) {
                previousContents[META_FILE] = rawMeta;
                nextContents[META_FILE] = JSON.stringify(metaMap, null, 2);
            } else if (sidecar === TAGS_FILE) {
                previousContents[TAGS_FILE] = rawTags;
                nextContents[TAGS_FILE] = JSON.stringify(tagsMap, null, 2);
            } else if (sidecar === FACET_VALUES_FILE) {
                previousContents[FACET_VALUES_FILE] = rawFacetValues;
                nextContents[FACET_VALUES_FILE] = JSON.stringify(facetValues, null, 2);
            } else if (sidecar === FACET_VOCAB_FILE) {
                previousContents[FACET_VOCAB_FILE] = rawFacetVocab;
                nextContents[FACET_VOCAB_FILE] = JSON.stringify(facetVocab, null, 2);
            }
        }

        return { previews, affectedAssets, affectedSidecars, nextContents, previousContents };
    }

    async propose(actions: GovernanceAction[], summary: string): Promise<GovernancePlan> {
        this.ensureEnabled();
        if (actions.length === 0) {
            throw new GovernanceError('EMPTY_ACTIONS', '提案动作列表不能为空');
        }

        const fingerprint = await this.provider.getDirectoryFingerprint();
        const { previews, affectedAssets, affectedSidecars } = await this.computeMutations(actions);
        await this.checkHourlyQuota(affectedAssets.length);

        const createdAt = new Date().toISOString();
        const planId = `plan_${createdAt.replace(/[-:.TZ]/g, '').slice(0, 14)}_${randomBytes(3).toString('hex')}`;
        const planHash = createHash('sha256')
            .update(JSON.stringify({ fingerprint, summary, actions }))
            .digest('hex')
            .slice(0, 16);
        const confirmationPhrase = `CONFIRM-${planHash.slice(0, 6).toUpperCase()}`;

        const plan: GovernancePlan = {
            planId,
            planHash,
            confirmationPhrase,
            createdAt,
            expiresAtMs: Date.now() + PLAN_TTL_MS,
            fingerprint,
            summary,
            affectedAssets,
            affectedSidecars,
            actions,
            previews,
            requiresHumanConfirmation: true,
            humanPromptInstruction:
                `请先向用户完整展示上述 ${previews.length} 条拟变更明细与影响范围，获得用户明确确认并回复「${confirmationPhrase}」后，再调用 vpw_governance_apply。`,
        };

        this.pendingPlans.set(planId, plan);
        return plan;
    }

    async apply(input: {
        planId: string;
        planHash: string;
        humanConfirmed: boolean;
    }): Promise<{
        opId: string;
        appliedAt: string;
        affectedAssets: string[];
        affectedSidecars: string[];
        previews: ProposedChangePreview[];
        rollbackCommandHint: string;
        desktopSyncNote: string;
    }> {
        this.ensureEnabled();
        if (input.humanConfirmed !== true) {
            throw new GovernanceError(
                'HUMAN_CONFIRMATION_REQUIRED',
                '必须由用户明确确认（humanConfirmed: true）后才允许执行落盘。',
            );
        }

        const plan = this.pendingPlans.get(input.planId);
        if (!plan) {
            throw new GovernanceError('PLAN_NOT_FOUND', `未找到待执行提案 ${input.planId}（可能已执行、已过期或进程已重启）。`);
        }
        if (Date.now() > plan.expiresAtMs) {
            this.pendingPlans.delete(input.planId);
            throw new GovernanceError('PLAN_EXPIRED', `提案 ${input.planId} 已超过 15 分钟有效期，请重新 propose。`);
        }
        if (plan.planHash !== input.planHash) {
            throw new GovernanceError('PLAN_HASH_MISMATCH', 'planHash 与提案内容不匹配，拒绝执行。');
        }

        const release = await this.storage.acquireWriteLock();
        try {
            const currentFingerprint = await this.provider.getDirectoryFingerprint();
            if (currentFingerprint !== plan.fingerprint) {
                throw new GovernanceError(
                    'STALE_PLAN',
                    '资产库磁盘内容在提案后发生变化，当前提案已作废。请重新调用 vpw_governance_propose。',
                );
            }

            const { previews, affectedAssets, affectedSidecars, nextContents, previousContents } =
                await this.computeMutations(plan.actions);
            await this.checkHourlyQuota(affectedAssets.length);

            const appliedAt = new Date().toISOString();
            const opId = `op_${appliedAt.replace(/[-:.TZ]/g, '').slice(0, 14)}_${randomBytes(3).toString('hex')}`;

            const snapshot: GovernanceOpSnapshot = {
                opId,
                planId: plan.planId,
                planHash: plan.planHash,
                appliedAt,
                summary: plan.summary,
                actions: plan.actions,
                previousFiles: previousContents,
            };
            await this.storage.writeAgentOpSnapshot(opId, JSON.stringify(snapshot, null, 2));

            for (const sidecar of affectedSidecars) {
                await this.storage.writeRawSidecarAtomic(sidecar, nextContents[sidecar]);
            }

            const audit: GovernanceAuditRecord = {
                opId,
                kind: 'apply',
                planId: plan.planId,
                timestamp: appliedAt,
                summary: plan.summary,
                affectedAssets,
                affectedSidecars,
                actionsCount: plan.actions.length,
            };
            await this.storage.appendAuditLog(JSON.stringify(audit));

            this.pendingPlans.delete(plan.planId);

            return {
                opId,
                appliedAt,
                affectedAssets,
                affectedSidecars,
                previews,
                rollbackCommandHint: `如需撤销本次治理修改，可调用 vpw_governance_rollback(opId="${opId}")`,
                desktopSyncNote: DESKTOP_SYNC_NOTICE,
            };
        } finally {
            await release();
        }
    }

    async rollback(opId: string): Promise<{
        rollbackOpId: string;
        targetOpId: string;
        restoredFiles: string[];
        desktopSyncNote: string;
    }> {
        this.ensureEnabled();
        const rawSnapshot = await this.storage.readAgentOpSnapshot(opId);
        if (!rawSnapshot) {
            throw new GovernanceError('OP_SNAPSHOT_NOT_FOUND', `未找到操作快照 ${opId}`);
        }
        const snapshot = JSON.parse(rawSnapshot) as GovernanceOpSnapshot;

        const release = await this.storage.acquireWriteLock();
        try {
            const restoredFiles: string[] = [];
            for (const [sidecar, prevContent] of Object.entries(snapshot.previousFiles)) {
                if (prevContent === null) {
                    await this.storage.removeSidecarIfExists(sidecar);
                } else {
                    await this.storage.writeRawSidecarAtomic(sidecar, prevContent);
                }
                restoredFiles.push(sidecar);
            }

            const now = new Date().toISOString();
            const rollbackOpId = `rb_${now.replace(/[-:.TZ]/g, '').slice(0, 14)}_${randomBytes(3).toString('hex')}`;
            const audit: GovernanceAuditRecord = {
                opId: rollbackOpId,
                kind: 'rollback',
                targetOpId: opId,
                timestamp: now,
                summary: `回滚操作 ${opId}: ${snapshot.summary}`,
                affectedAssets: [],
                affectedSidecars: restoredFiles,
                actionsCount: restoredFiles.length,
            };
            await this.storage.appendAuditLog(JSON.stringify(audit));

            return {
                rollbackOpId,
                targetOpId: opId,
                restoredFiles,
                desktopSyncNote: DESKTOP_SYNC_NOTICE,
            };
        } finally {
            await release();
        }
    }

    async listHistory(limit = 20): Promise<GovernanceAuditRecord[]> {
        this.ensureEnabled();
        const lines = await this.storage.readAuditLogLines();
        const records: GovernanceAuditRecord[] = [];
        for (const line of lines) {
            try {
                records.push(JSON.parse(line) as GovernanceAuditRecord);
            } catch {
                // 忽略损坏行
            }
        }
        return records.reverse().slice(0, Math.max(1, Math.min(100, limit)));
    }
}
