import React, { useEffect, useRef } from 'react';
import { useVehicleStore } from '../../store/vehicleStore';
import { useShallow } from 'zustand/react/shallow';
import { loadAssetFile } from '../../utils/assetManager';
import { deriveCanonicalAssetProductNames } from '../../utils/assetKeyHeal';
import type { SheetData } from '../../types';

/**
 * 资产数据自动同步器 (Background Pump)
 * 职责：监听 activeAssets 与 assetVersion 变化，自动从文件系统读取 JSON 内容并注入 Store。
 *
 * - assetVersion / assetLibraryPath 变化：全量重读 activeAssets（就地改写/换库后必须刷新内容）；
 * - 仅 activeAssets 增删：增量读取新增文件，复用未变更文件的 SheetData 引用，避免勾选 1 台车重读 500 份文件；
 * - 携带 cancelled 竞态守卫，防止快速勾选时旧的 Promise.all 后返回覆盖新状态。
 */
const AssetDataSynchronizer: React.FC = () => {
    const {
        activeAssets,
        assetLibraryPath,
        assetVersion,
        setAssetFiles
    } = useVehicleStore(useShallow(state => ({
        activeAssets: state.activeAssets,
        assetLibraryPath: state.assetLibraryPath,
        assetVersion: state.assetVersion,
        setAssetFiles: state.setAssetFiles
    })));

    const lastSyncMetaRef = useRef<{ path: string | null; version: number } | null>(null);

    useEffect(() => {
        let cancelled = false;

        const syncData = async () => {
            if (!assetLibraryPath) {
                lastSyncMetaRef.current = { path: null, version: assetVersion };
                // 用 getState 读，避免把 assetFiles 放进依赖数组（setAssetFiles 会改它 → 死循环）
                if (useVehicleStore.getState().assetFiles.length > 0) setAssetFiles([]);
                return;
            }

            const prevMeta = lastSyncMetaRef.current;
            const canReuseExisting =
                prevMeta !== null &&
                prevMeta.path === assetLibraryPath &&
                prevMeta.version === assetVersion;

            const existingByName = new Map<string, SheetData>();
            if (canReuseExisting) {
                for (const file of useVehicleStore.getState().assetFiles) {
                    existingByName.set(file.fileName, file);
                }
            }

            try {
                const activeSet = new Set(activeAssets);
                const results = await Promise.all(
                    activeAssets.map(async fileName => {
                        const cached = existingByName.get(fileName);
                        if (cached) return cached;
                        try {
                            return await loadAssetFile(assetLibraryPath, fileName);
                        } catch (e) {
                            console.warn(`Failed to sync individual asset: ${fileName}`, e);
                            return null;
                        }
                    })
                );

                if (cancelled) return;

                lastSyncMetaRef.current = { path: assetLibraryPath, version: assetVersion };

                // 仅保留成功读取的文件，且必须在 activeAssets 名单内
                const finalFiles = results.filter((f): f is SheetData => f !== null && activeSet.has(f.fileName));

                setAssetFiles(finalFiles);

                // 数据行的 productName 可能与会话里持久化的选择 key 漂移
                // （资产被重新导入/改写过），按当前数据把旧 key 修正回规范产品名
                const canonical = deriveCanonicalAssetProductNames(finalFiles);
                if (Object.keys(canonical).length > 0) {
                    useVehicleStore.getState().healAssetSelectionKeys(canonical);
                }
            } catch (err) {
                console.error("AssetDataSynchronizer failed to sync", err);
            }
        };

        void syncData();
        return () => {
            cancelled = true;
        };
    }, [activeAssets, assetLibraryPath, assetVersion, setAssetFiles]);

    return null; // 背景组件，不渲染 UI
};

export default AssetDataSynchronizer;
