import { useEffect, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVehicleStore } from '../store/vehicleStore';
import { getAssetFilesWithInfo, getAssetScanCacheVersion, loadAssetMeta, loadAssetTags, type AssetFileInfo, type AssetMetaMap } from '../utils/assetManager';
import { buildGovernanceReport, extractBrandNames } from '../utils/assetGovernance';
import { getAssetTagGroupsSync } from '../utils/assetTagGroups';

/**
 * 资产库快照（infos + 标签 + 治理元数据 + 每车链头集合）：右栏摘要卡与资产检查器共用。
 *
 * 与 DataSourcePanel 的扫描相互独立（各自 effect 各自拉取），换取零耦合；
 * 刷新信号同为 store 的 assetVersion —— 对象级动作（useAssetActions）落盘后自动刷新。
 */
export interface AssetLibrarySnapshot {
    infos: AssetFileInfo[];
    tags: Record<string, string[]>;
    meta: AssetMetaMap;
    /** 每车版本链链头（最新版）文件名集合 */
    latestSet: Set<string>;
    loading: boolean;
}

const EMPTY_SNAPSHOT: AssetLibrarySnapshot = {
    infos: [],
    tags: {},
    meta: {},
    latestSet: new Set(),
    loading: false,
};

/** 稳定引用：加载态不再每次渲染新建对象导致下游 useMemo 失效 */
const LOADING_SNAPSHOT: AssetLibrarySnapshot = {
    ...EMPTY_SNAPSHOT,
    loading: true,
};

/**
 * 模块级共享快照缓存：按 `(assetLibraryPath, assetVersion)` 去重，
 * 避免 AssetPoolLayout / AssetCart / GlobalSearch / AliasResolver 等多处消费者
 * 同时重复读盘 _asset_meta.json / _asset_tags.json 并重复执行 buildGovernanceReport。
 */
let sharedCache: {
    key: string;
    snapshot: AssetLibrarySnapshot | null;
    promise: Promise<AssetLibrarySnapshot>;
} | null = null;

function fetchSharedSnapshot(libraryPath: string, key: string): Promise<AssetLibrarySnapshot> {
    if (sharedCache && sharedCache.key === key) {
        return sharedCache.promise;
    }
    const promise = (async (): Promise<AssetLibrarySnapshot> => {
        try {
            const [infos, tags, meta] = await Promise.all([
                getAssetFilesWithInfo(libraryPath),
                loadAssetTags(libraryPath),
                loadAssetMeta(libraryPath),
            ]);
            const brandNames = extractBrandNames(getAssetTagGroupsSync().groups);
            const latestSet = new Set(buildGovernanceReport(
                infos, meta, brandNames, info => info.announceNos || [],
            ).latestFileNames);
            const snap: AssetLibrarySnapshot = { infos, tags, meta, latestSet, loading: false };
            if (sharedCache?.key === key) {
                sharedCache.snapshot = snap;
            }
            return snap;
        } catch (e) {
            console.error('加载资产库快照失败', e);
            if (sharedCache?.key === key) {
                sharedCache = null;
            }
            return EMPTY_SNAPSHOT;
        }
    })();
    sharedCache = { key, snapshot: null, promise };
    return promise;
}

export function useAssetLibrarySnapshot(): AssetLibrarySnapshot {
    const { assetLibraryPath, assetVersion } = useVehicleStore(useShallow(state => ({
        assetLibraryPath: state.assetLibraryPath,
        assetVersion: state.assetVersion,
    })));
    const scanVer = getAssetScanCacheVersion();
    const key = assetLibraryPath ? `${assetLibraryPath}\u0000${assetVersion}\u0000${scanVer}` : '';
    // 按加载键（路径+版本）存结果：若模块缓存已命中同键快照则直接同步初始化
    const [loaded, setLoaded] = useState<{ key: string; snapshot: AssetLibrarySnapshot } | null>(() =>
        key && sharedCache?.key === key && sharedCache.snapshot
            ? { key, snapshot: sharedCache.snapshot }
            : null,
    );

    useEffect(() => {
        if (!assetLibraryPath || !key) return;
        if (sharedCache?.key === key && sharedCache.snapshot) return;
        let cancelled = false;
        void fetchSharedSnapshot(assetLibraryPath, key).then(snapshot => {
            if (!cancelled) setLoaded({ key, snapshot });
        });
        return () => { cancelled = true; };
    }, [assetLibraryPath, key]);

    if (!assetLibraryPath) return EMPTY_SNAPSHOT;
    if (loaded?.key === key) return loaded.snapshot;
    if (sharedCache?.key === key && sharedCache.snapshot) return sharedCache.snapshot;
    return LOADING_SNAPSHOT;
}
