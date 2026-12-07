import { z } from 'zod';

export type GovernanceTier = 'tier1' | 'tier2';

export interface GovernancePolicyConfig {
    enabled: boolean;
    allowedTiers: Set<GovernanceTier>;
    /** 单次提案最多影响的资产文件数（硬封顶 50） */
    maxFilesPerPlan: number;
    /** 滚动 1 小时内累计最多影响的资产文件数（硬封顶 100） */
    maxFilesPerHour: number;
    /** Tier 2 软退役单次最多占活跃活体总数的比例 */
    maxDeprecationFraction: number;
}

export const HARD_MAX_FILES_PER_PLAN = 50;
export const HARD_MAX_FILES_PER_HOUR = 100;
export const PLAN_TTL_MS = 15 * 60 * 1000;

export function createReadOnlyGovernancePolicy(): GovernancePolicyConfig {
    return {
        enabled: false,
        allowedTiers: new Set(),
        maxFilesPerPlan: 20,
        maxFilesPerHour: 50,
        maxDeprecationFraction: 0.1,
    };
}

export function buildGovernancePolicy(options: {
    allowGovernance: boolean;
    providerMode: 'local' | 'remote';
    scopeRaw?: string;
    maxFilesPerPlan?: number;
    maxFilesPerHour?: number;
}): GovernancePolicyConfig {
    if (!options.allowGovernance) {
        return createReadOnlyGovernancePolicy();
    }
    if (options.providerMode !== 'local') {
        throw new Error(
            '安全拒绝：远程 HTTP/中继模式永久严格只读（ADR-0004），禁止启用 --allow-governance 写能力。',
        );
    }

    const tiers = new Set<GovernanceTier>();
    const rawTokens = (options.scopeRaw || 'tier1')
        .split(',')
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
    for (const token of rawTokens) {
        if (token === 'tier1') tiers.add('tier1');
        else if (token === 'tier2') tiers.add('tier2');
        else {
            throw new Error(`未知治理权限档位「${token}」，仅允许 tier1 或 tier1,tier2`);
        }
    }
    if (tiers.size === 0) tiers.add('tier1');

    const perPlan = Math.min(
        HARD_MAX_FILES_PER_PLAN,
        Math.max(1, Math.floor(options.maxFilesPerPlan ?? 20)),
    );
    const perHour = Math.min(
        HARD_MAX_FILES_PER_HOUR,
        Math.max(perPlan, Math.floor(options.maxFilesPerHour ?? 50)),
    );

    return {
        enabled: true,
        allowedTiers: tiers,
        maxFilesPerPlan: perPlan,
        maxFilesPerHour: perHour,
        maxDeprecationFraction: 0.1,
    };
}

export const FacetOverridePatchSchema = z.object({
    manufacturer: z.string().max(120).optional(),
    vehicleFamily: z.string().max(60).optional(),
    batteryBrand: z.string().max(120).optional(),
    capacityKwh: z.number().positive().max(10000).optional(),
    admissionLevel: z.string().max(20).optional(),
    announceNos: z.array(z.string().min(1).max(60)).max(20).optional(),
}).refine(obj => Object.keys(obj).length > 0, { message: 'patch 不能为空对象' });

export const GovernanceActionSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('set_alias'),
        fileName: z.string().min(1),
        alias: z.string().max(80).nullable(),
        reason: z.string().min(1).max(300),
    }),
    z.object({
        type: z.literal('add_tags'),
        fileName: z.string().min(1),
        tags: z.array(z.string().min(1).max(60)).min(1).max(20),
        reason: z.string().min(1).max(300),
    }),
    z.object({
        type: z.literal('remove_tags'),
        fileName: z.string().min(1),
        tags: z.array(z.string().min(1).max(60)).min(1).max(20),
        reason: z.string().min(1).max(300),
    }),
    z.object({
        type: z.literal('set_facet_override'),
        fileName: z.string().min(1),
        patch: FacetOverridePatchSchema,
        reason: z.string().min(1).max(300),
    }),
    z.object({
        type: z.literal('add_vocab_alias'),
        dim: z.enum(['manufacturer', 'batteryBrand']),
        canonicalName: z.string().min(1).max(120),
        alias: z.string().min(1).max(120),
        reason: z.string().min(1).max(300),
    }),
    z.object({
        type: z.literal('deprecate_asset'),
        fileName: z.string().min(1),
        reason: z.string().min(1).max(300),
    }),
    z.object({
        type: z.literal('restore_asset'),
        fileName: z.string().min(1),
        reason: z.string().min(1).max(300),
    }),
]);

export type GovernanceAction = z.infer<typeof GovernanceActionSchema>;

export function actionTier(action: GovernanceAction): GovernanceTier {
    switch (action.type) {
        case 'deprecate_asset':
        case 'restore_asset':
            return 'tier2';
        default:
            return 'tier1';
    }
}
