import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { SheetData, DiffResult, MatchItem, VehicleParameter, CompareMode, RepairContext, AssetUpgradeDraft } from '../types';
import type { BatteryTransferPayload, CargoBoxTransferPayload, DesignerTransferPayload, DockFitTransferPayload, DynamicsTransferPayload, ProcessGuideTransferPayload, TurningTransferPayload } from '../types/moduleBridge';
import { calculateProductConfidence } from '../utils/productConfidence';
import { DEFAULT_POOL_SIDEBAR_WIDTH, DEFAULT_POOL_WORKSPACE_HEIGHT } from '../utils/poolLayout';
import { buildVehicleInstanceKey, getVehicleInstanceMetaFromParam, parseVehicleInstanceKey } from '../utils/vehicleInstance';
import { remapAssetSelectionKeys } from '../utils/assetKeyHeal';

export type { TurningTransferPayload };

/** 清空工作集前的快照：撤销时原样回填，保证「清空」可逆 */
export interface ActiveWorkspaceSnapshot {
    activeAssets: string[];
    selectedProductNames: string[];
    currentPurifyProduct: string | null;
    purifyReferenceProduct: string | null;
    currentCompareProducts: string[];
    currentMultiVehicleProducts: string[];
    currentBidPullProducts: string[];
    currentSmartFillProduct: string | null;
}

export interface VehicleStore {
    baseFile: SheetData | null;
    targetFile: SheetData | null;
    diffResult: DiffResult | null;
    compareMode: CompareMode;

    setBaseFile: (data: SheetData) => void;
    setTargetFile: (data: SheetData) => void;
    setDiffResult: (result: DiffResult) => void;
    setCompareMode: (mode: CompareMode) => void;

    // Smart Filler
    matchResults: MatchItem[];
    setMatchResults: (results: MatchItem[]) => void;
    updateMatchResult: (id: string, param: VehicleParameter | null) => void;
    updateManualValue: (id: string, value: string, opts?: { explicitEmpty?: boolean }) => void;

    // MIIT Data Import
    miitData: SheetData | null;
    setMiitData: (data: SheetData | null) => void;

    repairContext: RepairContext | null;
    setRepairContext: (context: RepairContext | null) => void;
    clearRepairContext: () => void;

    reset: () => void;

    // V3.0 Unified Pool
    uploadedFiles: SheetData[];
    selectedProductNames: string[];
    addFile: (file: SheetData) => void;
    removeFile: (fileName: string) => void;
    clearFiles: () => void;
    // 启动时由 sessionPersistence 从 appDataDir/session.json 恢复会话（大数组不再走 localStorage persist）
    hydrateSession: (partial: Partial<Pick<VehicleStore, 'uploadedFiles' | 'selectedProductNames' | 'confirmedProducts' | 'excludedProducts' | 'ignoredProductNames'>>) => void;
    setSelectedProductNames: (names: string[]) => void;
    // V3.0 Unified Pool Blacklist
    ignoredProductNames: string[];
    toggleIgnoreProduct: (name: string, ignore: boolean) => void;
    
    // V3.1 产品置信度管理
    confirmedProducts: string[];      // 用户确认的产品（低置信度但有效）
    excludedProducts: string[];       // 用户排除的产品（误识别的）
    confirmProduct: (name: string) => void;
    excludeProduct: (name: string) => void;
    resetProductStatus: (name: string) => void;
    renameFileName: (oldName: string, newName: string) => void;
    renameSubProduct: (fileName: string, oldProductName: string, newProductName: string) => void;
    renameAssetProduct: (fileName: string, oldProductName: string, newProductName: string) => void;

    // UX 持久化状态
    smartFillRequirements: string;
    multiVehicleFields: string;
    setSmartFillRequirements: (text: string) => void;
    setMultiVehicleFields: (text: string) => void;
    
    // V5.0 Asset Library
    assetLibraryPath: string | null;
    setAssetLibraryPath: (path: string | null) => void;
    /** 公告中心「查看关联资产」的一次性跳转信号（组级可带多公告号）：消费后清空（不持久化） */
    pendingAnnounceNoFilter: string[] | null;
    setPendingAnnounceNoFilter: (nos: string[] | null) => void;

    /** 全局搜索面板（⌘K）的一次性跳转信号：目标页 + 预填关键字，消费后清空（不持久化） */
    pendingGlobalSearch: { tab: string; keyword: string } | null;
    setPendingGlobalSearch: (signal: { tab: string; keyword: string } | null) => void;

    /** 整车设计 <-> 动力制动选型双向跨页传输信号（一次性，消费后清空，不持久化） */
    pendingDynamicsTransfer: DynamicsTransferPayload | null;
    setPendingDynamicsTransfer: (payload: DynamicsTransferPayload | null) => void;
    pendingDesignerTransfer: DesignerTransferPayload | null;
    setPendingDesignerTransfer: (payload: DesignerTransferPayload | null) => void;
    /** 整车设计当前实时参数镜像（不持久化，供动力制动选型「从整车设计导入」即刻读取） */
    latestDesignerSnapshot: DynamicsTransferPayload | null;
    setLatestDesignerSnapshot: (payload: DynamicsTransferPayload | null) => void;
    /** 整车设计 -> 转弯半径研究一次性传输信号（消费后清空，不持久化） */
    pendingTurningTransfer: TurningTransferPayload | null;
    setPendingTurningTransfer: (payload: TurningTransferPayload | null) => void;
    /** 转弯半径研究当前实时参数镜像（不持久化） */
    latestTurningSnapshot: TurningTransferPayload | null;
    setLatestTurningSnapshot: (payload: TurningTransferPayload | null) => void;
    /** 整车 BOM -> 电池续航（低压功耗与质量/电量）一次性传输信号（消费后清空，不持久化） */
    pendingBatteryTransfer: BatteryTransferPayload | null;
    setPendingBatteryTransfer: (payload: BatteryTransferPayload | null) => void;
    /** 整车 BOM -> 结构工艺（Phase 2 预留）一次性传输信号（消费后清空，不持久化） */
    pendingProcessGuideTransfer: ProcessGuideTransferPayload | null;
    setPendingProcessGuideTransfer: (payload: ProcessGuideTransferPayload | null) => void;
    /** 整车设计 -> 月台适配仿真一次性传输信号（消费后清空，不持久化） */
    pendingDockFitTransfer: DockFitTransferPayload | null;
    setPendingDockFitTransfer: (payload: DockFitTransferPayload | null) => void;
    /** 整车设计当前实时参数镜像（供月台适配仿真「从整车设计导入」即刻读取，不持久化） */
    latestDockFitSnapshot: DockFitTransferPayload | null;
    setLatestDockFitSnapshot: (payload: DockFitTransferPayload | null) => void;
    /** 整车设计 -> 货箱设计一次性传输信号（消费后清空，不持久化） */
    pendingCargoBoxTransfer: CargoBoxTransferPayload | null;
    setPendingCargoBoxTransfer: (payload: CargoBoxTransferPayload | null) => void;
    /** 整车设计当前实时参数镜像（供货箱设计「从整车设计快照导入」，不持久化） */
    latestCargoBoxSnapshot: CargoBoxTransferPayload | null;
    setLatestCargoBoxSnapshot: (payload: CargoBoxTransferPayload | null) => void;

    // V6.2 Global Module Selections (Synchronization)
    activeAssets: string[];
    addActiveAsset: (fileName: string, productName: string) => void;
    /** 批量激活资产（单次 set + 单次 persist，替代循环调 addActiveAsset 的 N 次写盘） */
    addActiveAssets: (items: Array<{ fileName: string; productName: string }>) => void;
    removeActiveAsset: (fileName: string, productName: string) => void;
    /** 清理磁盘上已不存在的悬空激活资产（例如经存量瘦身迁入 _history/、归档或外部删除后），避免工作区永久停留在「正在同步…」 */
    pruneMissingActiveAssets: (missingFileNames: string[]) => void;
    renameActiveAsset: (oldFileName: string, newFileName: string, newProductName: string) => void;
    /**
     * 清空工作集（资产车 + 本地车 + 各模块选中），返回清空前快照供「撤销」。
     * 与 removeActiveAsset 逐个删等价，但一次性落库：逐个删会触发 N 次
     * AssetDataSynchronizer 同步（每次都读写磁盘），且中间态可能把仍有引用的
     * 模块选中剪掉——撤销也回不来。
     */
    clearActiveWorkspace: () => ActiveWorkspaceSnapshot;
    restoreActiveWorkspace: (snapshot: ActiveWorkspaceSnapshot) => void;
    // 资产数据行的 productName 与会话选择 key 漂移时的自愈（见 utils/assetKeyHeal）
    healAssetSelectionKeys: (canonicalByFileName: Record<string, string>) => void;

    currentPurifyProduct: string | null;
    // 体检页的参考车型（视同更新的数据来源）
    purifyReferenceProduct: string | null;
    currentCompareProducts: string[];
    currentMultiVehicleProducts: string[];
    currentSmartFillProduct: string | null;
    currentBidPullProducts: string[];
    setPurifyProduct: (name: string | null) => void;
    setPurifyReferenceProduct: (name: string | null) => void;
    setCompareProducts: (names: string[]) => void;
    setMultiVehicleProducts: (names: string[]) => void;
    setSmartFillProduct: (name: string | null) => void;
    setBidPullProducts: (names: string[]) => void;

    /**
     * 必填基准组：以「字段与词表」里哪个字段组的 `required` 判定必填。
     * `null` = 不启用，界面上必填列/必填筛选整体不出现。
     * 全局一份：版本对比、资产池缺必填、报告导出读同一个基准，避免各页各说各话。
     */
    requiredBaselineGroupId: string | null;
    setRequiredBaselineGroupId: (groupId: string | null) => void;

    // 智能填报模式：单车填报 | 多车取数（字段关联）| 自由多车整理（原「多车型管理」）
    smartFillMode: 'single' | 'bidPull' | 'freeMulti';
    /**
     * 字段组模式下逐车型保存的人工修正值：车型 → 字段名 → 值。
     * 切车型时 matchResults 会被重建，修正值必须单独按车型存，
     * 否则「修完 A 切到 B」的成果全丢，也谈不上视同。
     */
    smartFillManualByProduct: Record<string, Record<string, string>>;
    setProductManualValue: (product: string, field: string, value: string | null) => void;
    setProductManualValuesBatch: (product: string, entries: Array<{ field: string; value: string | null }>) => void;
    setSmartFillMode: (mode: 'single' | 'bidPull' | 'freeMulti') => void;
    // 多车取数当前使用的关联方案 id（持久化，下次进入自动载入）
    bidPullSchemeId: string | null;
    setBidPullSchemeId: (id: string | null) => void;

    // V6.3 Data Pump (Asset Sync)
    assetFiles: SheetData[];
    setAssetFiles: (files: SheetData[]) => void;

    assetUpgradeDraft: AssetUpgradeDraft | null;
    setAssetUpgradeDraft: (draft: AssetUpgradeDraft | null) => void;

    poolSidebarWidth: number;
    poolWorkspaceHeight: number;
    setPoolSidebarWidth: (width: number) => void;
    setPoolWorkspaceHeight: (height: number) => void;
    resetPoolLayout: () => void;

    assetTagGroupsVersion: number;
    bumpAssetTagGroupsVersion: () => void;

    fieldGroupsVersion: number;
    bumpFieldGroupsVersion: () => void;

    assetVersion: number;
    bumpAssetVersion: () => void;

    bidMappingsVersion: number;
    bumpBidMappingsVersion: () => void;
}

/** 只取工作集相关字段：清空 / 撤销走同一份结构，避免两边漏字段 */
const takeWorkspaceSnapshot = (state: ActiveWorkspaceSnapshot): ActiveWorkspaceSnapshot => ({
    activeAssets: [...state.activeAssets],
    selectedProductNames: [...state.selectedProductNames],
    currentPurifyProduct: state.currentPurifyProduct,
    purifyReferenceProduct: state.purifyReferenceProduct,
    currentCompareProducts: [...state.currentCompareProducts],
    currentMultiVehicleProducts: [...state.currentMultiVehicleProducts],
    currentBidPullProducts: [...state.currentBidPullProducts],
    currentSmartFillProduct: state.currentSmartFillProduct,
});


export const useVehicleStore = create<VehicleStore>()(
    persist(
        (set) => ({
            baseFile: null,
    targetFile: null,
    diffResult: null,
    compareMode: 'content',

    setBaseFile: (data) => set({ baseFile: data }),
    setTargetFile: (data) => set({ targetFile: data }),
    setDiffResult: (result) => set({ diffResult: result }),
    setCompareMode: (mode) => set({ compareMode: mode }),

    // Smart Filler State
    matchResults: [],
    setMatchResults: (results) => set({ matchResults: results }),
    updateMatchResult: (id, param) => set((state) => ({
        matchResults: state.matchResults.map(m =>
            m.id === id ? { ...m, matchedParam: param, isManual: true, confidence: 1, manualValue: undefined } : m
        )
    })),
    updateManualValue: (id, value, opts) => set((state) => {
        // 行级更新：只替换命中项，避免全量 map 重建 matchResults 触发整表重渲染
        const index = state.matchResults.findIndex(m => m.id === id);
        if (index === -1) return {};

        const m = state.matchResults[index];
        let next: MatchItem;

        // 空值或纯空格 = 没填任何内容，恢复为自动匹配状态
        if (!value || !value.trim()) {
            // 手动输入模式下：空值 = 用户明确填报「空」，导出保持空值，不回退到自动匹配值
            if (opts?.explicitEmpty) {
                next = { ...m, manualValue: '', isManual: true };
            } else {
                next = { ...m, manualValue: undefined, isManual: false };
            }
        } else {
            // 如果修改后的值等于自动匹配的值，清除manualValue
            const autoMatchValue = m.matchedParam?.value?.toString() || '';
            if (value === autoMatchValue) {
                next = { ...m, manualValue: undefined, isManual: false };
            } else {
                // 否则标记为手动修改
                next = { ...m, manualValue: value, isManual: true };
            }
        }

        const nextResults = state.matchResults.slice();
        nextResults[index] = next;
        return { matchResults: nextResults };
    }),

    // MIIT Data Import State
    miitData: null,
    setMiitData: (data) => set({ miitData: data }),

    repairContext: null,
    setRepairContext: (context) => set({ repairContext: context }),
    clearRepairContext: () => set({ repairContext: null }),

    // Unified File Pool (V3.0)
    uploadedFiles: [],
    selectedProductNames: [],
    
    addFile: (file) => set((state) => {
        // Upsert 逻辑: 若存在同名文件，先把它清理掉，防止残留无效的选中状态
        const fileExists = state.uploadedFiles.some(f => f.fileName === file.fileName);
        let nextFiles = state.uploadedFiles;
        let nextSelectedNames = state.selectedProductNames;
        let nextConfirmed = state.confirmedProducts;
        let nextExcluded = state.excludedProducts;

        if (fileExists) {
            // 找出旧文件中所有的车型名，清理其相关状态
            const oldFile = state.uploadedFiles.find(f => f.fileName === file.fileName)!;
            const oldProducts = new Set(oldFile.data.map(p => getVehicleInstanceMetaFromParam('excel', oldFile, p).key));
            
            nextFiles = state.uploadedFiles.map(f => f.fileName === file.fileName ? file : f);
            
            // 清理状态
            nextSelectedNames = state.selectedProductNames.filter(name => !oldProducts.has(name));
            nextConfirmed = state.confirmedProducts.filter(name => !oldProducts.has(name));
            nextExcluded = state.excludedProducts.filter(name => !oldProducts.has(name));
            
            // 剔除可能的忽略名单
            state.ignoredProductNames = state.ignoredProductNames.filter(name => !oldProducts.has(name));
        } else {
            nextFiles = [...state.uploadedFiles, file];
        }

        // UX Lift: 自动勾选新文件里的高、中置信度车型
        const fileProducts = new Map<string, { name: string; paramCount: number }>();
        file.data.forEach(p => {
            const identity = getVehicleInstanceMetaFromParam('excel', file, p);
            const existing = fileProducts.get(identity.key);
            fileProducts.set(identity.key, {
                name: identity.productName,
                paramCount: (existing?.paramCount || 0) + 1,
            });
        });

        const autoSelected = Array.from(fileProducts.entries())
            .filter(([, product]) => calculateProductConfidence(product.name, product.paramCount).level !== 'low')
            .map(([instanceKey]) => instanceKey);

        // 去重：异源同名（asset vs excel）视为同一辆车，不重复勾选；
        // 同源异文件是两份独立数据，各自成为实例键
        const existingProductSources = new Map<string, Set<string>>();
        for (const k of nextSelectedNames) {
            const parsed = parseVehicleInstanceKey(k);
            if (!parsed) continue;
            let sources = existingProductSources.get(parsed.productName);
            if (!sources) {
                sources = new Set();
                existingProductSources.set(parsed.productName, sources);
            }
            sources.add(parsed.source);
        }
        const dedupedAutoSelected = autoSelected.filter(key => {
            const parsed = parseVehicleInstanceKey(key);
            if (!parsed) return false;
            const sources = existingProductSources.get(parsed.productName);
            if (!sources) return true;
            for (const src of sources) {
                if (src !== parsed.source) return false;
            }
            return true;
        });

        nextSelectedNames = Array.from(new Set([...nextSelectedNames, ...dedupedAutoSelected]));

        return { 
            uploadedFiles: nextFiles,
            selectedProductNames: nextSelectedNames,
            confirmedProducts: nextConfirmed,
            excludedProducts: nextExcluded
        };
    }),
    removeFile: (fileName) => set((state) => {
        const nextFiles = state.uploadedFiles.filter(f => f.fileName !== fileName);
        const removedFile = state.uploadedFiles.find(f => f.fileName === fileName);
        
        // 如果删除了文件，需要从中提取受影响的产品名
        const affectedSet = new Set(
            removedFile
                ? removedFile.data.map(p => getVehicleInstanceMetaFromParam('excel', removedFile, p).key)
                : [],
        );
            
        return {
            uploadedFiles: nextFiles,
            // 自动剪枝：从全局选中列表和各个模块的当前选中中剔除
            selectedProductNames: state.selectedProductNames.filter(n => !affectedSet.has(n)),
            ignoredProductNames: state.ignoredProductNames.filter(n => !affectedSet.has(n)),
            currentPurifyProduct: state.currentPurifyProduct && affectedSet.has(state.currentPurifyProduct) ? null : state.currentPurifyProduct,
            purifyReferenceProduct: state.purifyReferenceProduct && affectedSet.has(state.purifyReferenceProduct) ? null : state.purifyReferenceProduct,
            currentCompareProducts: state.currentCompareProducts.filter(n => !affectedSet.has(n)),
            currentMultiVehicleProducts: state.currentMultiVehicleProducts.filter(n => !affectedSet.has(n)),
            currentBidPullProducts: state.currentBidPullProducts.filter(n => !affectedSet.has(n)),
            currentSmartFillProduct: state.currentSmartFillProduct && affectedSet.has(state.currentSmartFillProduct) ? null : state.currentSmartFillProduct
        };
    }),
    clearFiles: () => set({
        uploadedFiles: [],
        selectedProductNames: [],
        ignoredProductNames: [],
        currentPurifyProduct: null,
        currentCompareProducts: [],
        currentMultiVehicleProducts: [],
        currentBidPullProducts: [],
        currentSmartFillProduct: null,
        assetFiles: []
    }),
    hydrateSession: (partial) => set(partial),
    setSelectedProductNames: (names) => set((state) => {
        const nameSet = new Set(names);
        return {
            selectedProductNames: names,
            // 自动剪枝：若某个模块选中的车型在总列表中被取消勾选了，则同步清理
            currentPurifyProduct: (state.currentPurifyProduct && nameSet.has(state.currentPurifyProduct)) ? state.currentPurifyProduct : null,
            currentCompareProducts: state.currentCompareProducts.filter(n => nameSet.has(n)),
            currentMultiVehicleProducts: state.currentMultiVehicleProducts.filter(n => nameSet.has(n)),
            currentBidPullProducts: state.currentBidPullProducts.filter(n => nameSet.has(n)),
            currentSmartFillProduct: (state.currentSmartFillProduct && nameSet.has(state.currentSmartFillProduct)) ? state.currentSmartFillProduct : null
        };
    }),
    
    ignoredProductNames: [],
    toggleIgnoreProduct: (name, ignore) => set((state) => {
        if (ignore) {
            // 当忽略时，还需要干掉勾选状态
            return {
                ignoredProductNames: Array.from(new Set([...state.ignoredProductNames, name])),
                selectedProductNames: state.selectedProductNames.filter(n => n !== name),
                currentPurifyProduct: state.currentPurifyProduct === name ? null : state.currentPurifyProduct,
                purifyReferenceProduct: state.purifyReferenceProduct === name ? null : state.purifyReferenceProduct,
                currentCompareProducts: state.currentCompareProducts.filter(n => n !== name),
                currentMultiVehicleProducts: state.currentMultiVehicleProducts.filter(n => n !== name),
                currentBidPullProducts: state.currentBidPullProducts.filter(n => n !== name),
                currentSmartFillProduct: state.currentSmartFillProduct === name ? null : state.currentSmartFillProduct
            };
        } else {
            return {
                ignoredProductNames: state.ignoredProductNames.filter(n => n !== name)
            };
        }
    }),

    // V3.1 产品置信度管理
    confirmedProducts: [],
    excludedProducts: [],
    
    confirmProduct: (name) => set((state) => ({
        confirmedProducts: state.confirmedProducts.includes(name) 
            ? state.confirmedProducts 
            : [...state.confirmedProducts, name],
        excludedProducts: state.excludedProducts.filter(n => n !== name),
        // 同时添加到选中列表
        selectedProductNames: state.selectedProductNames.includes(name)
            ? state.selectedProductNames
            : [...state.selectedProductNames, name]
    })),
    
    excludeProduct: (name) => set((state) => ({
        excludedProducts: state.excludedProducts.includes(name)
            ? state.excludedProducts
            : [...state.excludedProducts, name],
        confirmedProducts: state.confirmedProducts.filter(n => n !== name),
        // 从选中列表移除
        selectedProductNames: state.selectedProductNames.filter(n => n !== name)
    })),
    
    resetProductStatus: (name) => set((state) => ({
        confirmedProducts: state.confirmedProducts.filter(n => n !== name),
        excludedProducts: state.excludedProducts.filter(n => n !== name)
    })),

    // 纯粹地对引入时的工作台「文件容器」进行更名。绝不动用里面可能包含成百上千款的独立 productName 
    renameFileName: (oldName, newName) => set((state) => ({
        uploadedFiles: state.uploadedFiles.map(file => {
            if (file.fileName === oldName) {
                return { ...file, fileName: newName };
            }
            return file;
        })
    })),

    // 精确打击修改某一特定文件内的某一个特定的车型名称
    renameSubProduct: (fileName, oldProductName, newProductName) => set((state) => ({
        uploadedFiles: state.uploadedFiles.map(file => {
            if (file.fileName === fileName) {
                return {
                    ...file,
                    data: file.data.map(p => 
                        (p.productName || file.fileName) === oldProductName 
                            ? {
                                ...p,
                                productName: newProductName,
                                instanceKey: buildVehicleInstanceKey('excel', fileName, newProductName)
                            } 
                            : p
                    )
                };
            }
            return file;
        }),
        // 同步更改大纲选中索引数组
        selectedProductNames: state.selectedProductNames.map(n => n === buildVehicleInstanceKey('excel', fileName, oldProductName) ? buildVehicleInstanceKey('excel', fileName, newProductName) : n),
        confirmedProducts: state.confirmedProducts.map(n => n === buildVehicleInstanceKey('excel', fileName, oldProductName) ? buildVehicleInstanceKey('excel', fileName, newProductName) : n),
        excludedProducts: state.excludedProducts.map(n => n === buildVehicleInstanceKey('excel', fileName, oldProductName) ? buildVehicleInstanceKey('excel', fileName, newProductName) : n),
    })),

    renameAssetProduct: (fileName, oldProductName, newProductName) => set((state) => ({
        assetFiles: state.assetFiles.map(file => {
            if (file.fileName === fileName) {
                return {
                    ...file,
                        data: file.data.map(p =>
                            (p.productName || file.fileName) === oldProductName
                            ? {
                                ...p,
                                productName: newProductName,
                                instanceKey: buildVehicleInstanceKey('asset', fileName, newProductName)
                            }
                            : p
                    )
                };
            }
            return file;
        }),
        selectedProductNames: state.selectedProductNames.map(n => n === buildVehicleInstanceKey('asset', fileName, oldProductName) ? buildVehicleInstanceKey('asset', fileName, newProductName) : n),
        confirmedProducts: state.confirmedProducts.map(n => n === buildVehicleInstanceKey('asset', fileName, oldProductName) ? buildVehicleInstanceKey('asset', fileName, newProductName) : n),
        excludedProducts: state.excludedProducts.map(n => n === buildVehicleInstanceKey('asset', fileName, oldProductName) ? buildVehicleInstanceKey('asset', fileName, newProductName) : n),
        ignoredProductNames: state.ignoredProductNames.map(n => n === buildVehicleInstanceKey('asset', fileName, oldProductName) ? buildVehicleInstanceKey('asset', fileName, newProductName) : n),
        currentPurifyProduct: state.currentPurifyProduct === buildVehicleInstanceKey('asset', fileName, oldProductName) ? buildVehicleInstanceKey('asset', fileName, newProductName) : state.currentPurifyProduct,
        purifyReferenceProduct: state.purifyReferenceProduct === buildVehicleInstanceKey('asset', fileName, oldProductName) ? buildVehicleInstanceKey('asset', fileName, newProductName) : state.purifyReferenceProduct,
        currentCompareProducts: state.currentCompareProducts.map(n => n === buildVehicleInstanceKey('asset', fileName, oldProductName) ? buildVehicleInstanceKey('asset', fileName, newProductName) : n),
        currentMultiVehicleProducts: state.currentMultiVehicleProducts.map(n => n === buildVehicleInstanceKey('asset', fileName, oldProductName) ? buildVehicleInstanceKey('asset', fileName, newProductName) : n),
        currentBidPullProducts: state.currentBidPullProducts.map(n => n === buildVehicleInstanceKey('asset', fileName, oldProductName) ? buildVehicleInstanceKey('asset', fileName, newProductName) : n),
        currentSmartFillProduct: state.currentSmartFillProduct === buildVehicleInstanceKey('asset', fileName, oldProductName) ? buildVehicleInstanceKey('asset', fileName, newProductName) : state.currentSmartFillProduct,
    })),

    // UX 持久化
    smartFillRequirements: '',
    multiVehicleFields: '',
    setSmartFillRequirements: (text) => set({ smartFillRequirements: text }),
    setMultiVehicleFields: (text) => set({ multiVehicleFields: text }),

    // V5.0 资产库
    assetLibraryPath: null,
    setAssetLibraryPath: (path) => set({ assetLibraryPath: path }),
    pendingAnnounceNoFilter: null,
    setPendingAnnounceNoFilter: (nos) => set({ pendingAnnounceNoFilter: nos }),
    pendingGlobalSearch: null,
    setPendingGlobalSearch: (signal) => set({ pendingGlobalSearch: signal }),
    pendingDynamicsTransfer: null,
    setPendingDynamicsTransfer: (payload) => set({ pendingDynamicsTransfer: payload }),
    pendingDesignerTransfer: null,
    setPendingDesignerTransfer: (payload) => set({ pendingDesignerTransfer: payload }),
    latestDesignerSnapshot: null,
    setLatestDesignerSnapshot: (payload) => set({ latestDesignerSnapshot: payload }),
    pendingTurningTransfer: null,
    setPendingTurningTransfer: (payload) => set({ pendingTurningTransfer: payload }),
    latestTurningSnapshot: null,
    setLatestTurningSnapshot: (payload) => set({ latestTurningSnapshot: payload }),
    pendingBatteryTransfer: null,
    setPendingBatteryTransfer: (payload) => set({ pendingBatteryTransfer: payload }),
    pendingProcessGuideTransfer: null,
    setPendingProcessGuideTransfer: (payload) => set({ pendingProcessGuideTransfer: payload }),
    pendingDockFitTransfer: null,
    setPendingDockFitTransfer: (payload) => set({ pendingDockFitTransfer: payload }),
    latestDockFitSnapshot: null,
    setLatestDockFitSnapshot: (payload) => set({ latestDockFitSnapshot: payload }),
    pendingCargoBoxTransfer: null,
    setPendingCargoBoxTransfer: (payload) => set({ pendingCargoBoxTransfer: payload }),
    latestCargoBoxSnapshot: null,
    setLatestCargoBoxSnapshot: (payload) => set({ latestCargoBoxSnapshot: payload }),

    reset: () => set({
        baseFile: null,
        targetFile: null,
        diffResult: null,
        matchResults: [],
        compareMode: 'content',
        miitData: null,
        repairContext: null,
        assetUpgradeDraft: null,
        // V3.0
        uploadedFiles: [],
        selectedProductNames: [],
        // V3.1
        confirmedProducts: [],
        excludedProducts: [],
        currentPurifyProduct: null,
        currentCompareProducts: [],
        currentMultiVehicleProducts: [],
        currentBidPullProducts: [],
        currentSmartFillProduct: null,
        assetFiles: []
    }),

    // V6.2 Implementation
    activeAssets: [],
    addActiveAsset: (fileName, productName) => set((state) => {
        const newKey = buildVehicleInstanceKey('asset', fileName, productName);
        const newProductName = parseVehicleInstanceKey(newKey)?.productName;
        // 同名产品替换：资产版优先级高于 Excel/公告等原始来源
        const oldKeys = newProductName
            ? state.selectedProductNames.filter(k => {
                const parsed = parseVehicleInstanceKey(k);
                return parsed && parsed.productName === newProductName && parsed.source !== 'asset';
            })
            : [];
        const replaceInList = (list: string[]) =>
            Array.from(new Set(
                (oldKeys.length > 0 ? list.filter(k => !oldKeys.includes(k)) : list).concat(newKey)
            ));
        return {
            activeAssets: state.activeAssets.includes(fileName) 
                ? state.activeAssets 
                : [...state.activeAssets, fileName],
            selectedProductNames: replaceInList(state.selectedProductNames),
            currentCompareProducts: replaceInList(state.currentCompareProducts),
            currentMultiVehicleProducts: replaceInList(state.currentMultiVehicleProducts),
            currentBidPullProducts: replaceInList(state.currentBidPullProducts),
            currentSmartFillProduct: oldKeys.includes(state.currentSmartFillProduct || '') ? newKey : state.currentSmartFillProduct,
            currentPurifyProduct: oldKeys.includes(state.currentPurifyProduct || '') ? newKey : state.currentPurifyProduct,
            purifyReferenceProduct: oldKeys.includes(state.purifyReferenceProduct || '') ? newKey : state.purifyReferenceProduct,
        };
    }),
    addActiveAssets: (items) => set((state) => {
        if (items.length === 0) return {};
        const addedFiles: string[] = [];
        const activeFileSet = new Set(state.activeAssets);
        const newKeys: string[] = [];
        const newKeyByProductName = new Map<string, string>();
        for (const { fileName, productName } of items) {
            if (!activeFileSet.has(fileName)) {
                activeFileSet.add(fileName);
                addedFiles.push(fileName);
            }
            const newKey = buildVehicleInstanceKey('asset', fileName, productName);
            newKeys.push(newKey);
            const parsedName = parseVehicleInstanceKey(newKey)?.productName;
            if (parsedName) newKeyByProductName.set(parsedName, newKey);
        }
        // 同名产品替换：资产版优先级高于 Excel/公告等原始来源
        const replacedOldKeyToNew = new Map<string, string>();
        for (const k of state.selectedProductNames) {
            const parsed = parseVehicleInstanceKey(k);
            if (!parsed || parsed.source === 'asset') continue;
            const replacement = newKeyByProductName.get(parsed.productName);
            if (replacement) replacedOldKeyToNew.set(k, replacement);
        }
        const replaceInList = (list: string[]) => {
            const base = replacedOldKeyToNew.size > 0
                ? list.filter(k => !replacedOldKeyToNew.has(k))
                : list;
            return Array.from(new Set([...base, ...newKeys]));
        };
        return {
            activeAssets: addedFiles.length > 0 ? [...state.activeAssets, ...addedFiles] : state.activeAssets,
            selectedProductNames: replaceInList(state.selectedProductNames),
            currentCompareProducts: replaceInList(state.currentCompareProducts),
            currentMultiVehicleProducts: replaceInList(state.currentMultiVehicleProducts),
            currentBidPullProducts: replaceInList(state.currentBidPullProducts),
            currentSmartFillProduct: (state.currentSmartFillProduct && replacedOldKeyToNew.get(state.currentSmartFillProduct)) ?? state.currentSmartFillProduct,
            currentPurifyProduct: (state.currentPurifyProduct && replacedOldKeyToNew.get(state.currentPurifyProduct)) ?? state.currentPurifyProduct,
            purifyReferenceProduct: (state.purifyReferenceProduct && replacedOldKeyToNew.get(state.purifyReferenceProduct)) ?? state.purifyReferenceProduct,
        };
    }),
    removeActiveAsset: (fileName, productName) => set((state) => {
        const removedKey = buildVehicleInstanceKey('asset', fileName, productName);
        return {
            activeAssets: state.activeAssets.filter(n => n !== fileName),
            selectedProductNames: state.selectedProductNames.filter(n => n !== removedKey),
            // 同步修剪各模块的当前选中，保持状态闭环
            currentPurifyProduct: state.currentPurifyProduct === removedKey ? null : state.currentPurifyProduct,
            purifyReferenceProduct: state.purifyReferenceProduct === removedKey ? null : state.purifyReferenceProduct,
            currentCompareProducts: state.currentCompareProducts.filter(n => n !== removedKey),
            currentMultiVehicleProducts: state.currentMultiVehicleProducts.filter(n => n !== removedKey),
            currentBidPullProducts: state.currentBidPullProducts.filter(n => n !== removedKey),
            currentSmartFillProduct: state.currentSmartFillProduct === removedKey ? null : state.currentSmartFillProduct,
        };
    }),
    pruneMissingActiveAssets: (missingFileNames) => set((state) => {
        if (missingFileNames.length === 0) return {};
        const missingSet = new Set(missingFileNames);
        const isMissingKey = (key: string | null): boolean => {
            if (!key) return false;
            const parsed = parseVehicleInstanceKey(key);
            return Boolean(parsed && parsed.source === 'asset' && missingSet.has(parsed.fileName));
        };
        const filterList = (list: string[]) => {
            const next = list.filter(k => !isMissingKey(k));
            return next.length === list.length ? list : next;
        };
        const nextActive = state.activeAssets.filter(f => !missingSet.has(f));
        return {
            activeAssets: nextActive.length === state.activeAssets.length ? state.activeAssets : nextActive,
            selectedProductNames: filterList(state.selectedProductNames),
            confirmedProducts: filterList(state.confirmedProducts),
            excludedProducts: filterList(state.excludedProducts),
            ignoredProductNames: filterList(state.ignoredProductNames),
            currentCompareProducts: filterList(state.currentCompareProducts),
            currentMultiVehicleProducts: filterList(state.currentMultiVehicleProducts),
            currentBidPullProducts: filterList(state.currentBidPullProducts),
            currentPurifyProduct: isMissingKey(state.currentPurifyProduct) ? null : state.currentPurifyProduct,
            purifyReferenceProduct: isMissingKey(state.purifyReferenceProduct) ? null : state.purifyReferenceProduct,
            currentSmartFillProduct: isMissingKey(state.currentSmartFillProduct) ? null : state.currentSmartFillProduct,
        };
    }),
    clearActiveWorkspace: () => {
        // 快照在同一个 set 里取：zustand 的 set 是同步的，取到的就是清空前的状态
        let snapshot: ActiveWorkspaceSnapshot;
        set((state) => {
            snapshot = takeWorkspaceSnapshot(state);
            return {
                activeAssets: [],
                selectedProductNames: [],
                currentPurifyProduct: null,
                purifyReferenceProduct: null,
                currentCompareProducts: [],
                currentMultiVehicleProducts: [],
                currentBidPullProducts: [],
                currentSmartFillProduct: null,
            };
        });
        return snapshot!;
    },
    restoreActiveWorkspace: (snapshot) => set({
        activeAssets: snapshot.activeAssets,
        selectedProductNames: snapshot.selectedProductNames,
        currentPurifyProduct: snapshot.currentPurifyProduct,
        purifyReferenceProduct: snapshot.purifyReferenceProduct,
        currentCompareProducts: snapshot.currentCompareProducts,
        currentMultiVehicleProducts: snapshot.currentMultiVehicleProducts,
        currentBidPullProducts: snapshot.currentBidPullProducts,
        currentSmartFillProduct: snapshot.currentSmartFillProduct,
    }),
    renameActiveAsset: (oldFileName, newFileName, newProductName) => set((state) => {
        const oldProductName = state.assetFiles.find(file => file.fileName === oldFileName)?.data[0]?.productName
            || oldFileName.replace(/\.json$/i, '');
        const oldKey = buildVehicleInstanceKey('asset', oldFileName, oldProductName);
        const newKey = buildVehicleInstanceKey('asset', newFileName, newProductName);

        return {
            activeAssets: state.activeAssets.map(n => n === oldFileName ? newFileName : n),
            selectedProductNames: state.selectedProductNames.map(n => {
                return n === oldKey ? newKey : n;
            }),
            currentPurifyProduct: state.currentPurifyProduct === oldKey
                ? newKey
                : state.currentPurifyProduct,
            purifyReferenceProduct: state.purifyReferenceProduct === oldKey
                ? newKey
                : state.purifyReferenceProduct,
            currentCompareProducts: state.currentCompareProducts.map(n =>
                n === oldKey ? newKey : n
            ),
            currentMultiVehicleProducts: state.currentMultiVehicleProducts.map(n =>
                n === oldKey ? newKey : n
            ),
            currentBidPullProducts: state.currentBidPullProducts.map(n =>
                n === oldKey ? newKey : n
            ),
            currentSmartFillProduct: state.currentSmartFillProduct === oldKey
                ? newKey
                : state.currentSmartFillProduct,
        };
    }),
    // 把各选择列表里 asset::文件名::旧名 的 key 统一重映射为数据行当前的规范产品名；
    // 无漂移时各列表保持原引用，不触发订阅方重渲染
    healAssetSelectionKeys: (canonicalByFileName) => set((state) => {
        const selectedProductNames = remapAssetSelectionKeys(state.selectedProductNames, canonicalByFileName);
        const confirmedProducts = remapAssetSelectionKeys(state.confirmedProducts, canonicalByFileName);
        const excludedProducts = remapAssetSelectionKeys(state.excludedProducts, canonicalByFileName);
        const ignoredProductNames = remapAssetSelectionKeys(state.ignoredProductNames, canonicalByFileName);
        const currentCompareProducts = remapAssetSelectionKeys(state.currentCompareProducts, canonicalByFileName);
        const currentMultiVehicleProducts = remapAssetSelectionKeys(state.currentMultiVehicleProducts, canonicalByFileName);
        const currentBidPullProducts = remapAssetSelectionKeys(state.currentBidPullProducts, canonicalByFileName);
        const remapSingle = (value: string | null) =>
            value ? remapAssetSelectionKeys([value], canonicalByFileName)[0] ?? null : null;
        const currentSmartFillProduct = remapSingle(state.currentSmartFillProduct);
        const currentPurifyProduct = remapSingle(state.currentPurifyProduct);
        const purifyReferenceProduct = remapSingle(state.purifyReferenceProduct);
        if (
            selectedProductNames === state.selectedProductNames &&
            confirmedProducts === state.confirmedProducts &&
            excludedProducts === state.excludedProducts &&
            ignoredProductNames === state.ignoredProductNames &&
            currentCompareProducts === state.currentCompareProducts &&
            currentMultiVehicleProducts === state.currentMultiVehicleProducts &&
            currentBidPullProducts === state.currentBidPullProducts &&
            currentSmartFillProduct === state.currentSmartFillProduct &&
            currentPurifyProduct === state.currentPurifyProduct &&
            purifyReferenceProduct === state.purifyReferenceProduct
        ) {
            return {};
        }
        return {
            selectedProductNames,
            confirmedProducts,
            excludedProducts,
            ignoredProductNames,
            currentCompareProducts,
            currentMultiVehicleProducts,
            currentBidPullProducts,
            currentSmartFillProduct,
            currentPurifyProduct,
            purifyReferenceProduct,
        };
    }),

    currentPurifyProduct: null,
    purifyReferenceProduct: null,
    currentCompareProducts: [],
    currentMultiVehicleProducts: [],
    currentSmartFillProduct: null,
    currentBidPullProducts: [],
    setPurifyProduct: (name) => set({ currentPurifyProduct: name }),
    setPurifyReferenceProduct: (name) => set({ purifyReferenceProduct: name }),
    setCompareProducts: (names) => set({ currentCompareProducts: names }),
    setMultiVehicleProducts: (names) => set({ currentMultiVehicleProducts: names }),
    setSmartFillProduct: (name) => set({ currentSmartFillProduct: name }),
    setBidPullProducts: (names) => set({ currentBidPullProducts: names }),

    requiredBaselineGroupId: null,
    setRequiredBaselineGroupId: (groupId) => set({ requiredBaselineGroupId: groupId }),

    smartFillMode: 'single',
    setSmartFillMode: (mode) => set({ smartFillMode: mode }),
    smartFillManualByProduct: {},
    setProductManualValue: (product, field, value) => set((state) => {
        const forProduct = { ...(state.smartFillManualByProduct[product] ?? {}) };
        if (value === null) delete forProduct[field];
        else forProduct[field] = value;
        return {
            smartFillManualByProduct: { ...state.smartFillManualByProduct, [product]: forProduct },
        };
    }),
    setProductManualValuesBatch: (product, entries) => set((state) => {
        if (entries.length === 0) return {};
        const forProduct = { ...(state.smartFillManualByProduct[product] ?? {}) };
        for (const { field, value } of entries) {
            if (value === null) delete forProduct[field];
            else forProduct[field] = value;
        }
        return {
            smartFillManualByProduct: { ...state.smartFillManualByProduct, [product]: forProduct },
        };
    }),
    bidPullSchemeId: null,
    setBidPullSchemeId: (id) => set({ bidPullSchemeId: id }),

    // V6.3 Implementation
    assetFiles: [],
    setAssetFiles: (files) => set({ assetFiles: files }),

    assetUpgradeDraft: null,
    setAssetUpgradeDraft: (draft) => set({ assetUpgradeDraft: draft }),

    poolSidebarWidth: DEFAULT_POOL_SIDEBAR_WIDTH,
    poolWorkspaceHeight: DEFAULT_POOL_WORKSPACE_HEIGHT,
    setPoolSidebarWidth: (width) => set({ poolSidebarWidth: width }),
    setPoolWorkspaceHeight: (height) => set({ poolWorkspaceHeight: height }),
    resetPoolLayout: () => set({
        poolSidebarWidth: DEFAULT_POOL_SIDEBAR_WIDTH,
        poolWorkspaceHeight: DEFAULT_POOL_WORKSPACE_HEIGHT,
    }),

    assetTagGroupsVersion: 0,
    bumpAssetTagGroupsVersion: () => set((state) => ({ assetTagGroupsVersion: state.assetTagGroupsVersion + 1 })),

    fieldGroupsVersion: 0,
    bumpFieldGroupsVersion: () => set((state) => ({ fieldGroupsVersion: state.fieldGroupsVersion + 1 })),

    assetVersion: 0,
    bumpAssetVersion: () => set((state) => ({ assetVersion: state.assetVersion + 1 })),

    bidMappingsVersion: 0,
    bumpBidMappingsVersion: () => set((state) => ({ bidMappingsVersion: state.bidMappingsVersion + 1 })),
}), {
    name: 'vehicle-parameter-storage',
    storage: createJSONStorage(() => localStorage),
    partialize: (state) => ({
        smartFillRequirements: state.smartFillRequirements,
        multiVehicleFields: state.multiVehicleFields,
        smartFillMode: state.smartFillMode,
        smartFillManualByProduct: state.smartFillManualByProduct,
        bidPullSchemeId: state.bidPullSchemeId,
        requiredBaselineGroupId: state.requiredBaselineGroupId,
        assetLibraryPath: state.assetLibraryPath,
        activeAssets: state.activeAssets,
        purifyReferenceProduct: state.purifyReferenceProduct,
        poolSidebarWidth: state.poolSidebarWidth,
        poolWorkspaceHeight: state.poolWorkspaceHeight,
        // 核心分析环境（uploadedFiles/selected*/confirmed*/excluded*/ignored*）已迁移至
        // appDataDir/session.json，由 src/utils/sessionPersistence.ts 异步持久化，
        // 避免每次 set() 在主线程同步序列化 MB 级数据写 localStorage
    }),
}));
