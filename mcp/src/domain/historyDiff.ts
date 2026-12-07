import type { VehicleParameter } from '../../../src/types';
import { compareParamKey, normalizeCompareValue } from '../../../src/utils/assetCompare';

export interface HistoryParamDiff {
    key: string;
    group: string;
    name: string;
    kind: 'added' | 'removed' | 'changed';
    before: string;
    after: string;
}

export interface HistoryDiffResult {
    addedCount: number;
    removedCount: number;
    changedCount: number;
    unchangedCount: number;
    diffs: HistoryParamDiff[];
}

function toGroupedMap(params: VehicleParameter[]): Map<string, { group: string; name: string; value: string }> {
    const map = new Map<string, { group: string; name: string; value: string }>();
    for (const p of params) {
        const key = compareParamKey(p);
        const val = normalizeCompareValue(p.value);
        const existing = map.get(key);
        if (!existing || (existing.value === '' && val !== '')) {
            map.set(key, {
                group: p.group || '未分组',
                name: p.name,
                value: val,
            });
        }
    }
    return map;
}

export function diffParameterSnapshots(
    beforeParams: VehicleParameter[],
    afterParams: VehicleParameter[],
): HistoryDiffResult {
    const beforeMap = toGroupedMap(beforeParams);
    const afterMap = toGroupedMap(afterParams);

    const diffs: HistoryParamDiff[] = [];
    let addedCount = 0;
    let removedCount = 0;
    let changedCount = 0;
    let unchangedCount = 0;

    for (const [key, after] of afterMap) {
        const before = beforeMap.get(key);
        if (!before) {
            if (after.value !== '') {
                addedCount += 1;
                diffs.push({
                    key,
                    group: after.group,
                    name: after.name,
                    kind: 'added',
                    before: '',
                    after: after.value,
                });
            } else {
                unchangedCount += 1;
            }
            continue;
        }
        if (before.value === after.value) {
            unchangedCount += 1;
        } else if (before.value === '' && after.value !== '') {
            addedCount += 1;
            diffs.push({
                key,
                group: after.group,
                name: after.name,
                kind: 'added',
                before: '',
                after: after.value,
            });
        } else if (before.value !== '' && after.value === '') {
            removedCount += 1;
            diffs.push({
                key,
                group: after.group,
                name: after.name,
                kind: 'removed',
                before: before.value,
                after: '',
            });
        } else {
            changedCount += 1;
            diffs.push({
                key,
                group: after.group,
                name: after.name,
                kind: 'changed',
                before: before.value,
                after: after.value,
            });
        }
    }

    for (const [key, before] of beforeMap) {
        if (!afterMap.has(key) && before.value !== '') {
            removedCount += 1;
            diffs.push({
                key,
                group: before.group,
                name: before.name,
                kind: 'removed',
                before: before.value,
                after: '',
            });
        }
    }

    return {
        addedCount,
        removedCount,
        changedCount,
        unchangedCount,
        diffs,
    };
}
