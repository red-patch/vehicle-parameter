import { useCallback, useEffect, useMemo, useState } from 'react';
import { message } from 'antd';
import type { SheetData, VehicleParameter } from '../../types';
import type { CompareRow } from '../../utils/compareMatrix';
import { getVehicleProductName } from '../../utils/vehicleInstance';
import { loadAssetFile } from '../../utils/assetManager';
import { DEFAULT_FACET_VOCAB } from '../../utils/assetFacets';
import { getEnumValuesSync } from '../../utils/attributeEnums';
import type { FieldEditRow, FieldEditSourceRow, FieldTarget } from '../../utils/assetFieldEdit';
import { commitBatchParamFieldEdit } from '../../utils/batchFieldCommit';
import AssetBatchFieldEditor from '../AssetLibrary/AssetBatchFieldEditor';

interface UseCompareBatchFieldEditParams {
    assetLibraryPath: string | null | undefined;
    localSelection: string[];
    assetFiles: SheetData[];
    assetSourceByProduct: Map<string, string>;
    comparisonData: CompareRow[];
    mergeByFieldName: boolean;
    bumpAssetVersion?: () => void;
}

interface ActiveBatchEditState {
    record: CompareRow;
    matchGroup: boolean;
}

/**
 * 参数对比页的行内「批量修复此字段」能力：
 * 复用 AssetBatchFieldEditor，自动带入当前对比中的资产车并锁定当前参数行，
 * 写入走 commitBatchParamFieldEdit（整批原子提交 + 历史批次记录）并刷新 assetVersion。
 */
export function useCompareBatchFieldEdit({
    assetLibraryPath,
    localSelection,
    assetFiles,
    assetSourceByProduct,
    comparisonData,
    mergeByFieldName,
    bumpAssetVersion,
}: UseCompareBatchFieldEditParams) {
    const [active, setActive] = useState<ActiveBatchEditState | null>(null);
    const [loadedParams, setLoadedParams] = useState<Record<string, VehicleParameter[]>>({});

    // 去重提取当前对比里由资产文件支撑的车辆（保持用户选择顺序）
    const assetTargets = useMemo(() => {
        const seen = new Set<string>();
        const list: Array<{ instanceKey: string; fileName: string; productName: string }> = [];
        for (const instanceKey of localSelection) {
            const fileName = assetSourceByProduct.get(instanceKey);
            if (!fileName || seen.has(fileName)) continue;
            seen.add(fileName);
            list.push({
                instanceKey,
                fileName,
                productName: getVehicleProductName(instanceKey) || fileName.replace(/\.json$/i, ''),
            });
        }
        return list;
    }, [localSelection, assetSourceByProduct]);

    const assetFileDataByName = useMemo(() => {
        const map = new Map<string, VehicleParameter[]>();
        for (const sheet of assetFiles) {
            map.set(sheet.fileName, sheet.data);
        }
        return map;
    }, [assetFiles]);

    // 抽屉打开时，若个别资产尚未出现在 store.assetFiles 中则按需读盘补齐
    useEffect(() => {
        if (!active || !assetLibraryPath) return;
        const missing = assetTargets
            .map(t => t.fileName)
            .filter(fn => !assetFileDataByName.has(fn) && !(fn in loadedParams));
        if (missing.length === 0) return;

        let cancelled = false;
        (async () => {
            const pairs = await Promise.all(missing.map(async fileName => {
                try {
                    const sheet = await loadAssetFile(assetLibraryPath, fileName);
                    return [fileName, sheet?.data ?? []] as const;
                } catch {
                    return [fileName, []] as const;
                }
            }));
            if (cancelled) return;
            setLoadedParams(prev => ({ ...prev, ...Object.fromEntries(pairs) }));
        })();
        return () => { cancelled = true; };
    }, [active, assetLibraryPath, assetTargets, assetFileDataByName, loadedParams]);

    const rows = useMemo<FieldEditSourceRow[]>(() => {
        if (!active) return [];
        return assetTargets.map(t => ({
            fileName: t.fileName,
            productName: t.productName,
            isLatest: true,
            params: assetFileDataByName.get(t.fileName) ?? loadedParams[t.fileName] ?? [],
        }));
    }, [active, assetTargets, assetFileDataByName, loadedParams]);

    const initialTarget = useMemo<FieldTarget | null>(() => {
        if (!active) return null;
        return {
            layer: 'param',
            name: active.record.name,
            group: active.record.group,
            matchGroup: active.matchGroup,
        };
    }, [active]);

    const paramFields = useMemo(
        () => (active ? [{ name: active.record.name, group: active.record.group }] : []),
        [active],
    );

    const openRowBatchEdit = useCallback((record: CompareRow) => {
        const matchGroup = !mergeByFieldName
            && comparisonData.filter(r => r.name === record.name).length > 1;
        setActive({ record, matchGroup });
    }, [comparisonData, mergeByFieldName]);

    const closeDrawer = useCallback(() => {
        setActive(null);
        setLoadedParams({});
    }, []);

    const handleSave = useCallback(async (payload: {
        target: FieldTarget;
        value: string | number;
        rows: FieldEditRow[];
    }) => {
        if (!assetLibraryPath || payload.target.layer !== 'param') return;
        const { saved, failed } = await commitBatchParamFieldEdit(
            assetLibraryPath,
            payload.target,
            String(payload.value),
            payload.rows,
        );
        bumpAssetVersion?.();
        if (failed.length > 0) {
            message.warning(`已更新 ${saved} 个资产，${failed.length} 个失败：${failed.slice(0, 3).join('、')}${failed.length > 3 ? ' 等' : ''}`);
        } else {
            message.success(`已更新 ${saved} 个资产的「${payload.target.name}」`);
        }
        closeDrawer();
    }, [assetLibraryPath, bumpAssetVersion, closeDrawer]);

    const canBatchEdit = Boolean(assetLibraryPath) && assetTargets.length >= 1;

    const batchFieldEditorDrawer = active ? (
        <AssetBatchFieldEditor
            open={Boolean(active)}
            title={`批量修复参数 · ${active.record.name}`}
            rows={rows}
            paramFields={paramFields}
            vocab={DEFAULT_FACET_VOCAB}
            getParamEnumValues={getEnumValuesSync}
            initialTarget={initialTarget}
            lockTarget
            paramOnly
            hideLatestFilter
            onClose={closeDrawer}
            onSave={handleSave}
        />
    ) : null;

    return {
        canBatchEdit,
        assetTargetCount: assetTargets.length,
        openRowBatchEdit,
        batchFieldEditorDrawer,
    };
}
