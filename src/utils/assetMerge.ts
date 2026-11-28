import type { VehicleParameter } from '../types';
import { computeParamsContentHash } from './assetIdentity';

// ============================================================
// 资产治理 2.0：统一字段级增量合并引擎（纯函数，零 IO）
//
// 见 docs/plans/2026-11-22-asset-governance-v2-design.md §5.2
//
// 五条合并铁律：
// 1. 空值不抹有值（导入为空时绝不覆盖活体非空值）
// 2. 保护旧独有字段（old_only 默认保留）
// 3. 保护已定型槽位（导入缺准入等级/年款时保留活体已有值）
// 4. manual 人工精校保护（editedBy === 'manual' 遇到不同导入值标红默认留旧）
// 5. 写入标记：合并采用的新值标 editedBy: 'import'，保留的原值维持原标记
// ============================================================

export type MergeFieldCategory =
    | 'same'
    | 'new_field'
    | 'fill_empty'
    | 'conflict'
    | 'old_only';

export type ConflictKind = 'source_update' | 'manual_protected';
export type MergeFieldDecision = 'keep_old' | 'use_new';

export interface FieldMergeItem {
    key: string;
    fieldName: string;
    group: string;
    oldValue: string;
    newValue: string;
    category: MergeFieldCategory;
    conflictKind?: ConflictKind;
    decision: MergeFieldDecision;
    oldParam: VehicleParameter | null;
    newParam: VehicleParameter | null;
}

export type MergeOverallCategory = 'unchanged' | 'safe_increment' | 'conflict';

export interface FieldMergePlan {
    category: MergeOverallCategory;
    items: FieldMergeItem[];
    summary: {
        same: number;
        newField: number;
        fillEmpty: number;
        oldOnly: number;
        sourceConflict: number;
        manualConflict: number;
    };
}

export interface BuildMergePlanOptions {
    /** 普通系统字段冲突的默认策略：'use_new'（采纳最新导入值）或 'keep_old'（保守留旧） */
    defaultSourceConflictDecision?: MergeFieldDecision;
    /** 触碰 manual 人工精校字段的默认策略（强烈建议保持 'keep_old'） */
    defaultManualConflictDecision?: MergeFieldDecision;
}

const normValue = (v: unknown): string => String(v ?? '').trim();

const normFieldKey = (name: string): string =>
    name.replace(/\s+/g, '').replace(/（/g, '(').replace(/）/g, ')').toLowerCase();

/**
 * 构建字段级合并方案（活体旧参数 vs 导入新参数）。
 * 优先按规范字段名对齐（忽略不同模板的分组命名差异与空白差异），避免同字段因分组不同造成假增删。
 */
export const buildFieldMergePlan = (
    liveParams: VehicleParameter[],
    incomingParams: VehicleParameter[],
    options: BuildMergePlanOptions = {},
): FieldMergePlan => {
    const sourceConflictDefault = options.defaultSourceConflictDecision ?? 'use_new';
    const manualConflictDefault = options.defaultManualConflictDecision ?? 'keep_old';

    // 快速路径：内容指纹一致直接判 unchanged
    if (computeParamsContentHash(liveParams) === computeParamsContentHash(incomingParams)) {
        return {
            category: 'unchanged',
            items: [],
            summary: {
                same: liveParams.length,
                newField: 0,
                fillEmpty: 0,
                oldOnly: 0,
                sourceConflict: 0,
                manualConflict: 0,
            },
        };
    }

    const liveByKey = new Map<string, VehicleParameter>();
    for (const p of liveParams) {
        const k = normFieldKey(p.name || '');
        if (!k) continue;
        // 同名重复行优先保留有值行
        const existing = liveByKey.get(k);
        if (!existing || (!normValue(existing.value) && normValue(p.value))) {
            liveByKey.set(k, p);
        }
    }

    const incomingByKey = new Map<string, VehicleParameter>();
    for (const p of incomingParams) {
        const k = normFieldKey(p.name || '');
        if (!k) continue;
        const existing = incomingByKey.get(k);
        if (!existing || (!normValue(existing.value) && normValue(p.value))) {
            incomingByKey.set(k, p);
        }
    }

    const items: FieldMergeItem[] = [];
    const summary = {
        same: 0,
        newField: 0,
        fillEmpty: 0,
        oldOnly: 0,
        sourceConflict: 0,
        manualConflict: 0,
    };

    // 遍历导入字段
    for (const [key, newParam] of incomingByKey.entries()) {
        const oldParam = liveByKey.get(key) ?? null;
        const oldVal = normValue(oldParam?.value);
        const newVal = normValue(newParam.value);

        if (!oldParam) {
            // 纯空模板新字段直接跳过，不算实质变化
            if (!newVal) continue;
            summary.newField += 1;
            items.push({
                key,
                fieldName: newParam.name,
                group: newParam.group || '未分组',
                oldValue: '',
                newValue: newVal,
                category: 'new_field',
                decision: 'use_new',
                oldParam: null,
                newParam,
            });
            continue;
        }

        // 铁律 1：导入为空 → 绝不清空已有值，视为无变化/保留旧值
        if (!newVal) {
            summary.same += 1;
            items.push({
                key,
                fieldName: oldParam.name,
                group: oldParam.group || newParam.group || '未分组',
                oldValue: oldVal,
                newValue: '',
                category: 'same',
                decision: 'keep_old',
                oldParam,
                newParam,
            });
            continue;
        }

        if (oldVal === newVal) {
            summary.same += 1;
            items.push({
                key,
                fieldName: oldParam.name,
                group: oldParam.group || newParam.group || '未分组',
                oldValue: oldVal,
                newValue: newVal,
                category: 'same',
                decision: 'keep_old',
                oldParam,
                newParam,
            });
            continue;
        }

        if (!oldVal && newVal) {
            summary.fillEmpty += 1;
            items.push({
                key,
                fieldName: oldParam.name,
                group: oldParam.group || newParam.group || '未分组',
                oldValue: '',
                newValue: newVal,
                category: 'fill_empty',
                decision: 'use_new',
                oldParam,
                newParam,
            });
            continue;
        }

        // 双方均有非空值且不一致 → 冲突，区分是否触碰 manual 人工精校值
        const isManual = oldParam.editedBy === 'manual';
        const conflictKind: ConflictKind = isManual ? 'manual_protected' : 'source_update';
        if (isManual) summary.manualConflict += 1;
        else summary.sourceConflict += 1;

        items.push({
            key,
            fieldName: oldParam.name,
            group: oldParam.group || newParam.group || '未分组',
            oldValue: oldVal,
            newValue: newVal,
            category: 'conflict',
            conflictKind,
            decision: isManual ? manualConflictDefault : sourceConflictDefault,
            oldParam,
            newParam,
        });
    }

    // 遍历活体独有字段（铁律 2：默认保留）
    for (const [key, oldParam] of liveByKey.entries()) {
        if (incomingByKey.has(key)) continue;
        summary.oldOnly += 1;
        items.push({
            key,
            fieldName: oldParam.name,
            group: oldParam.group || '未分组',
            oldValue: normValue(oldParam.value),
            newValue: '',
            category: 'old_only',
            decision: 'keep_old',
            oldParam,
            newParam: null,
        });
    }

    const totalConflicts = summary.sourceConflict + summary.manualConflict;
    const totalIncrements = summary.newField + summary.fillEmpty;
    const category: MergeOverallCategory = totalConflicts > 0
        ? 'conflict'
        : totalIncrements > 0
            ? 'safe_increment'
            : 'unchanged';

    return { category, items, summary };
};

/** 批量切换某计划中所有冲突项的决策（支持「仅切普通系统冲突，继续保护人工精校」或「全部切换」） */
export const applyConflictStrategyToPlan = (
    plan: FieldMergePlan,
    decision: MergeFieldDecision,
    includeManual = false,
): FieldMergePlan => ({
    ...plan,
    items: plan.items.map(item => {
        if (item.category !== 'conflict') return item;
        if (!includeManual && item.conflictKind === 'manual_protected') return item;
        return { ...item, decision };
    }),
});

/** 更新单条字段的合并决策 */
export const setFieldDecisionInPlan = (
    plan: FieldMergePlan,
    key: string,
    decision: MergeFieldDecision,
): FieldMergePlan => ({
    ...plan,
    items: plan.items.map(item => (item.key === key ? { ...item, decision } : item)),
});

/**
 * 将 FieldMergePlan 物化为最终要落盘的 VehicleParameter[]，并返回改动统计摘要。
 * 保持原有活体参数顺序，新增字段追加在末尾。
 */
export const applyFieldMergePlan = (
    liveParams: VehicleParameter[],
    plan: FieldMergePlan,
    productName: string,
    nowIso: string = new Date().toISOString(),
): {
    mergedParams: VehicleParameter[];
    diffSummary: { added: number; modified: number; protectedManual: number };
    hasEffectiveChange: boolean;
} => {
    const decisionByKey = new Map(plan.items.map(i => [i.key, i] as const));
    const handledKeys = new Set<string>();
    const merged: VehicleParameter[] = [];

    let added = 0;
    let modified = 0;
    let protectedManual = 0;

    for (const oldParam of liveParams) {
        const key = normFieldKey(oldParam.name || '');
        const item = key ? decisionByKey.get(key) : undefined;
        if (!item) {
            merged.push({ ...oldParam, productName });
            continue;
        }
        handledKeys.add(key);

        if (item.decision === 'use_new' && item.newParam) {
            const wasEmpty = !normValue(oldParam.value);
            if (wasEmpty) added += 1;
            else modified += 1;
            merged.push({
                ...oldParam,
                value: item.newParam.value,
                rowCheck: item.newParam.rowCheck ?? oldParam.rowCheck,
                originSheet: item.newParam.originSheet ?? oldParam.originSheet,
                productName,
                updatedAt: nowIso,
                editedBy: 'import',
            });
        } else {
            if (item.category === 'conflict' && item.conflictKind === 'manual_protected') {
                protectedManual += 1;
            }
            merged.push({ ...oldParam, productName });
        }
    }

    // 追加新增字段（new_field 且 decision === 'use_new'）
    for (const item of plan.items) {
        if (handledKeys.has(item.key)) continue;
        if (item.category === 'new_field' && item.decision === 'use_new' && item.newParam) {
            added += 1;
            merged.push({
                ...item.newParam,
                productName,
                updatedAt: nowIso,
                editedBy: 'import',
            });
        }
    }

    return {
        mergedParams: merged,
        diffSummary: { added, modified, protectedManual },
        hasEffectiveChange: added > 0 || modified > 0,
    };
};

/**
 * 存量瘦身专用：仅用旧版本的非空字段补全活体上的空缺（绝不覆盖活体已有值）。
 */
export const mergeComplementaryFields = (
    winnerParams: VehicleParameter[],
    siblingParamSets: VehicleParameter[][],
    productName: string,
): { mergedParams: VehicleParameter[]; filledCount: number } => {
    const byKey = new Map<string, number>();
    const result: VehicleParameter[] = winnerParams.map((p, idx) => {
        const k = normFieldKey(p.name || '');
        if (k && !byKey.has(k)) byKey.set(k, idx);
        return { ...p, productName };
    });

    let filledCount = 0;
    for (const siblingParams of siblingParamSets) {
        for (const sp of siblingParams) {
            const val = normValue(sp.value);
            if (!val) continue;
            const k = normFieldKey(sp.name || '');
            if (!k) continue;
            const idx = byKey.get(k);
            if (idx === undefined) {
                byKey.set(k, result.length);
                result.push({ ...sp, productName });
                filledCount += 1;
            } else if (!normValue(result[idx].value)) {
                result[idx] = { ...result[idx], value: sp.value };
                filledCount += 1;
            }
        }
    }

    return { mergedParams: result, filledCount };
};
