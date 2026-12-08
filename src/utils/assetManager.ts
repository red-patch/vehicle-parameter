import { writeTextFile, readTextFile, exists, readDir, remove, rename, mkdir } from '@tauri-apps/plugin-fs';
import { join } from '@tauri-apps/api/path';
import type { AssetCommitSource, SheetData, VehicleParameter } from '../types';
import { getAssetBaseName, toAssetFileName } from './assetNaming';
import { buildBatchTagUpdates } from './assetTagBatch';
import { computeParamsContentHash } from './assetIdentity';
import { reconcileHistoryIndex, syncHistoryIndexOnDelete, syncHistoryIndexOnRename } from './assetHistory';
import { loadFacetValues, saveFacetValues } from './assetFacets';

/**
 * 结构化的资产文件格式
 */
export interface AssetFileFormat {
    version: string;
    productName: string;
    createdAt: string;
    updatedAt: string;
    /** 人工显式区分版型（资产治理 2.0，可选） */
    variant?: string;
    /** 活体累计修订次数（缺省 1） */
    revisionCount?: number;
    /** 最近一次提交来源 */
    lastSource?: AssetCommitSource;
    /** 最近一次关联导入批次 ID */
    lastBatchId?: string;
    parameters: VehicleParameter[];
}

/**
 * 将整车数据保存为标准化的 JSON 资产文件
 * @param libraryPath 资产库根目录
 * @param fileName 文件名 (需含 .json 后缀)
 * @param productName 车型名称
 * @param parameters 参数列表
 * @returns 最终保存的绝对路径
 */
export const saveAssetFile = async (
    libraryPath: string,
    fileName: string,
    productName: string,
    parameters: VehicleParameter[],
    createdAt?: string
): Promise<string> => {
    // 确保有后缀
    const finalFileName = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
    const fullPath = await join(libraryPath, finalFileName);

    // 新建时 createdAt 与 updatedAt 必须同一时刻：分两次取 new Date() 会跨毫秒，
    // 把「刚建的文件」记成「创建早于更新」（护栏见 assetManager.persist.test.ts）
    const now = new Date().toISOString();
    const data: AssetFileFormat = {
        version: '1.0',
        productName,
        // 覆盖式写入会丢原创建时间；调用方（读-改-写）应传入旧值保真，未传则按新建处理
        createdAt: createdAt || now,
        updatedAt: now,
        parameters
    };

    const jsonString = JSON.stringify(data, null, 2);
    await writeTextFile(fullPath, jsonString);

    invalidateAssetScanCache();
    return fullPath;
};

/**
 * 检查资产文件是否存在
 * @param libraryPath 资产库根目录
 * @param fileName 文件名
 */
export const checkAssetExists = async (libraryPath: string, fileName: string): Promise<boolean> => {
    const finalFileName = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
    const fullPath = await join(libraryPath, finalFileName);
    return await exists(fullPath);
};

/**
 * 生成不与现有文件冲突的文件名基名（永不静默覆盖，ADR-0002）。
 * 冲突时依次尝试「基名-新版本」「基名-新版本2」…
 */
export const ensureUniqueAssetFileName = async (libraryPath: string, baseName: string): Promise<string> => {
    const base = getAssetBaseName(baseName) || '未命名';
    if (!await checkAssetExists(libraryPath, base)) return base;
    let i = 1;
    while (true) {
        const candidate = i === 1 ? `${base}-新版本` : `${base}-新版本${i}`;
        if (!await checkAssetExists(libraryPath, candidate)) return candidate;
        i++;
    }
};

// ==================== 批量导入落盘 ====================

export interface BatchSaveItem {
    /** unique 模式：期望基名（不含 .json），冲突时 Rust 侧自动追加 -新版本 */
    baseName?: string;
    /** fixed 模式：直接写入该文件名（替换旧版内容场景） */
    fixedFileName?: string;
    productName: string;
    /** 参数数组原样透传，保留 rowCheck/originSheet 等全部字段 */
    parameters: unknown[];
}

export interface BatchSaveResultItem {
    index: number;
    fileName: string;
    ok: boolean;
    error?: string;
}

/**
 * 批量保存资产文件：Tauri 下走 Rust save_assets_batch（一次 IPC 完成唯一名解析 +
 * N 个文件写盘，数百行批次的主路径）；非 Tauri 环境回退为 JS 批内去重 + 分块并发写。
 */
export const saveAssetsBatch = async (
    libraryPath: string,
    items: BatchSaveItem[],
    nowIso: string = new Date().toISOString(),
): Promise<BatchSaveResultItem[]> => {
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const batchResults = await invoke<BatchSaveResultItem[]>('save_assets_batch', { path: libraryPath, items, nowIso });
            // 仅在有实际落盘时失效缓存；全部失败则盘上无变化，缓存仍有效
            if (batchResults.some(r => r.ok)) invalidateAssetScanCache();
            return batchResults;
        } catch (e) {
            console.warn('save_assets_batch 失败，回退 JS 实现', e);
        }
    }

    // JS 回退：先顺序解析批内唯一名（含磁盘查重），再分块并发写
    const taken = new Set<string>();
    const resolved: { index: number; item: BatchSaveItem; fileName: string }[] = [];
    for (let index = 0; index < items.length; index++) {
        const item = items[index];
        if (item.fixedFileName) {
            const fixed = item.fixedFileName.endsWith('.json') ? item.fixedFileName : `${item.fixedFileName}.json`;
            taken.add(fixed);
            resolved.push({ index, item, fileName: fixed });
            continue;
        }
        const base = getAssetBaseName(item.baseName || '') || '未命名';
        let candidate = `${base}.json`;
        let i = 1;
        while (taken.has(candidate) || await checkAssetExists(libraryPath, candidate)) {
            const suffix = i === 1 ? '-新版本' : `-新版本${i}`;
            candidate = `${base}${suffix}.json`;
            i++;
        }
        taken.add(candidate);
        resolved.push({ index, item, fileName: candidate });
    }

    const results: BatchSaveResultItem[] = [];
    const CHUNK = 12;
    for (let i = 0; i < resolved.length; i += CHUNK) {
        await Promise.all(resolved.slice(i, i + CHUNK).map(async ({ index, item, fileName }) => {
            try {
                const data: AssetFileFormat = {
                    version: '1.0',
                    productName: item.productName,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                    parameters: item.parameters as VehicleParameter[],
                };
                await writeTextFile(await join(libraryPath, fileName), JSON.stringify(data, null, 2));
                results.push({ index, fileName, ok: true });
            } catch (e) {
                results.push({ index, fileName, ok: false, error: e instanceof Error ? e.message : String(e) });
            }
        }));
    }
    // 仅在有实际落盘时失效缓存；全部失败则盘上无变化，缓存仍有效
    if (results.some(r => r.ok)) invalidateAssetScanCache();
    return results.sort((a, b) => a.index - b.index);
};

/** 判断是否为资产数据文件（排除元数据/配置文件） */
const isAssetDataFile = (name: string) =>
    name.endsWith('.json') && !name.startsWith('_') && !name.startsWith('custom_');

/**
 * 获取资产库中的所有预设文件
 * @param libraryPath 资产库根目录
 */
export const getAssetFiles = async (libraryPath: string): Promise<string[]> => {
    try {
        if (!await exists(libraryPath)) return [];
        const entries = await readDir(libraryPath);
        return entries
            .filter(entry => entry.name && isAssetDataFile(entry.name))
            .map(entry => entry.name!);
    } catch (error) {
        console.error("Failed to read asset directory", error);
        return [];
    }
};

export interface AssetFileInfo {
    fileName: string;
    productName: string;
    updatedAt: string | null;
    totalParams: number;
    filledParams: number;
    /** 公告号列表（从参数中提取的产品号/产品ID/公告号等） */
    announceNos: string[];
    /** 车辆型号（公告数据源以此为公告号） */
    vehicleModel: string | null;
    /** 数据级别（治理）：参数含「准入信息」组 → 公告/准入级 */
    hasAdmissionInfo: boolean;
    /** 审批状态（治理）：准入信息里「审批状态」的值（已审核/驳回） */
    approvalStatus: string | null;
    /** 主机厂原文（整车生产企业 > 公告申报企业 > 企业名称；受控属性派生，前端词表归一） */
    manufacturerRaw?: string | null;
    /** 电池品牌原文（动力电池包厂商，回退单体生产企业） */
    batteryBrandRaw?: string | null;
    /** 电量（kWh）原文（可能带注记/多值，前端归一） */
    capacityRaw?: string | null;
    /** 准入等级原文（产品等级标准） */
    admissionLevelRaw?: string | null;
    /** 准入编号列表（ZR...；流程关联属性，不再作身份键） */
    admissionNos?: string[];
    /** 年款原文（年款 / 车型年款；两段式身份可选槽位 / 无公告车型必填维） */
    modelYearRaw?: string | null;
    /** 车型族群原文（参数「车型族群」，用于受控属性自动派生） */
    vehicleFamilyRaw?: string | null;
    /** 公告批次原文（公告批次 / 批次 / 工信部批次，用于跨批次核心件换代识别） */
    announcementBatchRaw?: string | null;
    /** 有效参数规范内容指纹（FNV-1a 64-bit hex，与 Rust scan_one 同算法） */
    contentHash?: string;
    /** 人工显式区分版型（可选） */
    variant?: string | null;
    /** 活体累计修订次数（缺省 1） */
    revisionCount?: number;
    /** 最近一次提交来源 */
    lastSource?: AssetCommitSource | string | null;
}

/**
 * 扫描结果短缓存（内存治理 P0-3）。
 *
 * 同一份资产库元信息此前被 6 处独立拉取（DataSourcePanel / useAssetLibrarySnapshot /
 * FileManager / AnnouncementArchiveList ×2 / AnnouncementBatchImportModal），
 * 每次都是一轮 Rust 全库扫描 + 解析。这里按 (库路径, 版本) 去重：
 * - 命中直接复用，绝不返回过期数据——任何写操作都必须调用 invalidateAssetScanCache()。
 * - 存 Promise 而非结果：并发首拉也只会触发一次扫描。
 */
let scanCache: { key: string; promise: Promise<AssetFileInfo[]> } | null = null;
let scanCacheVersion = 0;

/** 资产库发生任何写操作（保存/重命名/删除/归档）后必须调用 */
export const invalidateAssetScanCache = (): void => {
    scanCache = null;
    scanCacheVersion += 1;
};

/** 供上层快照缓存感知扫描缓存失效版本（同步失效，避免读到旧快照） */
export const getAssetScanCacheVersion = (): number => scanCacheVersion;

/**
 * 遍历并轻量解析资产库的所有文件，获得核心元信息和概览统计
 *
 * Tauri 环境优先走 Rust 命令 scan_asset_library：读文件+解析+统计全部在
 * Rust 线程池完成，只回传元信息——资产库达数百文件/几十 MB 时，主线程
 * 不再被 JSON.parse 分片阻塞（这是页面切换卡顿的主因）。
 */
const scanAssetFiles = async (libraryPath: string): Promise<AssetFileInfo[]> => {
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            const results = await invoke<AssetFileInfo[]>('scan_asset_library', { path: libraryPath });
            // 扫描对账：清掉 tags/meta 中指向已不存在文件的悬空条目（外部手工删除/移动）
            await reconcileSidecarEntries(libraryPath, results.map(r => r.fileName));
            return results;
        } catch (e) {
            console.warn('Rust scan_asset_library 失败，回退 JS 实现', e);
        }
    }
    try {
        if (!await exists(libraryPath)) return [];
        const entries = await readDir(libraryPath);
        const files = entries.filter(entry => entry.name && isAssetDataFile(entry.name)).map(e => e.name!);
        
        const results = await Promise.all(
            files.map(async fileName => {
                const fullPath = await join(libraryPath, fileName);
                try {
                    const content = await readTextFile(fullPath);
                    const parsed: AssetFileFormat = JSON.parse(content);
                    const params = parsed.parameters || [];
                    const filled = params.filter(p => p.value !== undefined && p.value !== null && String(p.value).trim() !== '').length;

                    // 提取公告号：从参数中扫描公告相关字段
                    // 仅保留形如 JHC6507BEVR2 的纯车架号，过滤掉复合ID（如 "V7E 50kwh_20260303-JHC6507BEVR2"）
                    const ANNOUNCE_NAME_KEYS = ['公告号', '产品号', '产品ID', '公告产品号', '产品编号'];
                    const announceNos = Array.from(new Set(
                        params
                            .filter(p => ANNOUNCE_NAME_KEYS.some(k => p.name === k || p.name?.includes(k)))
                            .map(p => String(p.value ?? '').trim())
                            .filter(v => /^[A-Za-z0-9]+$/.test(v)) // 只取纯车架号格式（不区分大小写）
                    ));

                    // 公告数据源的公告号 = 车辆型号
                    const vehicleModelParam = params.find(p => p.name === '车辆型号');
                    const vehicleModel = vehicleModelParam?.value ? String(vehicleModelParam.value).trim() : null;

                    // 治理字段：与 Rust scan_one 对齐
                    const hasAdmissionInfo = params.some(p => (p.group || '').includes('准入'));
                    const statusParam = params.find(p => p.name === '审批状态' && String(p.value ?? '').trim() !== '');
                    const approvalStatus = statusParam ? String(statusParam.value).trim() : null;

                    // 受控属性派生原文：与 Rust scan_one 同口径同优先级
                    const textOf = (p: { value?: unknown }): string | null => {
                        const v = p.value;
                        if (v === undefined || v === null) return null;
                        const s = String(v).trim();
                        return s === '' ? null : s;
                    };
                    const firstOf = (names: string[]): string | null => {
                        for (const n of names) {
                            const hit = params.find(p => p.name === n);
                            const t = hit ? textOf(hit) : null;
                            if (t) return t;
                        }
                        return null;
                    };
                    const manufacturerRaw = firstOf(['整车生产企业', '公告申报企业', '企业名称']);
                    const batteryBrandRaw = firstOf(['动力电池包厂商', '动力电池单体生产企业']);
                    const capacityRaw = textOf(params.find(p => (p.name || '').includes('动力电池包电量')) || {});
                    const admissionLevelRaw = textOf(params.find(p => p.name === '产品等级标准') || {});
                    const admissionNos = Array.from(new Set(
                        params
                            .filter(p => (p.name || '').includes('准入编号'))
                            .map(p => textOf(p))
                            .filter((v): v is string => !!v)
                    ));
                    const modelYearRaw = firstOf(['年款', '车型年款', '年款/版本']);
                    const vehicleFamilyRaw = firstOf(['车型族群']);
                    const announcementBatchRaw = firstOf(['公告批次', '批次', '工信部批次']);
                    const contentHash = computeParamsContentHash(params);

                    return {
                        fileName,
                        productName: parsed.productName || fileName.replace(/\.json$/i, ''),
                        updatedAt: parsed.updatedAt || parsed.createdAt || null,
                        totalParams: params.length,
                        filledParams: filled,
                        announceNos,
                        vehicleModel,
                        hasAdmissionInfo,
                        approvalStatus,
                        manufacturerRaw,
                        batteryBrandRaw,
                        capacityRaw,
                        admissionLevelRaw,
                        admissionNos,
                        modelYearRaw,
                        vehicleFamilyRaw,
                        announcementBatchRaw,
                        contentHash,
                        variant: parsed.variant?.trim() || null,
                        revisionCount: Math.max(1, parsed.revisionCount ?? 1),
                        lastSource: parsed.lastSource ?? null,
                    };
                } catch (e) {
                    console.warn(`Failed to parse asset file ${fileName}`, e);
                    return null;
                }
            })
        );
        
        const infos = results.filter(Boolean) as AssetFileInfo[];
        // 扫描对账：清掉 tags/meta 中指向已不存在文件的悬空条目（外部手工删除/移动）
        await reconcileSidecarEntries(libraryPath, infos.map(r => r.fileName));
        return infos;
    } catch (error) {
        console.error("Failed to read asset directory with info", error);
        return [];
    }
};

/**
 * 资产库扫描缓存入口：按 (库路径, 版本) 复用同一份 Promise，
 * 任何写操作后由 invalidateAssetScanCache() 递增版本使其失效。
 *
 * @param force 跳过缓存强制重扫。用于「刷新资产库」按钮——缓存只在应用内写操作时
 *   失效，而应用外的文件增删改（用户在 Finder 里操作）不会触发任何失效信号。
 */
export const getAssetFilesWithInfo = async (
    libraryPath: string,
    force = false
): Promise<AssetFileInfo[]> => {
    const key = `${libraryPath}\u0000${scanCacheVersion}`;
    // 严格比较 true：直传事件对象给这个参数会得到 truthy，误触发强制重扫
    if (force !== true && scanCache?.key === key) return scanCache.promise;
    const promise = scanAssetFiles(libraryPath);
    scanCache = { key, promise };
    // 空结果一律不缓存：scanAssetFiles 对失败是「吞错 → 回退」，瞬时故障与真空库
    // 都表现为 []，无法在此层区分。固化一次故障会让 UI 长期显示空库；空库重扫近乎零成本。
    promise.then(
        infos => { if (infos.length === 0 && scanCache?.key === key) scanCache = null; },
        () => { if (scanCache?.key === key) scanCache = null; },
    );
    return promise;
};

/**
 * 加载并解析一个本地 JSON 资产文件，转为标准 SheetData 以供系统复用
 * @param libraryPath 资产库根目录
 * @param fileName 文件名
 */
export const loadAssetFile = async (libraryPath: string, fileName: string): Promise<SheetData | null> => {
    try {
        const fullPath = await join(libraryPath, fileName);
        if (!await exists(fullPath)) return null;
        
        const content = await readTextFile(fullPath);
        const parsed: AssetFileFormat = JSON.parse(content);
        const assetProductName = parsed.productName || fileName.replace(/\.json$/i, '');

        const normalizedData = (parsed.parameters || []).map(p => ({
            ...p,
            productName: p.productName || assetProductName
        }));

        return {
            fileName: fileName,
            data: normalizedData,
            rawHeaders: ['参数分组', '参数名称', '参数值'],
            // 文件级元数据（读-改-写保真：saveAssetFile 需要 productName，且不应重置 createdAt）
            productName: parsed.productName,
            createdAt: parsed.createdAt,
            updatedAt: parsed.updatedAt,
            variant: parsed.variant,
            revisionCount: parsed.revisionCount,
            lastSource: parsed.lastSource,
            lastBatchId: parsed.lastBatchId,
        };
    } catch (error) {
        console.error("Failed to load asset file", error);
        return null;
    }
};

/**
 * 尝试从资产库加载自定义 JSON 配置文件
 * @param libraryPath 资产库根目录
 * @param fileName 文件名（如 custom_enums.json）
 */
export const loadCustomConfig = async <T>(libraryPath: string, fileName: string): Promise<T | null> => {
    try {
        if (!libraryPath) return null;
        const fullPath = await join(libraryPath, fileName);
        if (!await exists(fullPath)) return null;
        
        const content = await readTextFile(fullPath);
        return JSON.parse(content) as T;
    } catch (error) {
        console.error(`Failed to load custom config ${fileName}`, error);
        return null;
    }
};

/**
 * 重命名资产库中的文件
 * @param libraryPath 资产库根目录
 * @param oldFileName 旧文件名
 * @param newFileName 新文件名
 */
export const renameAssetFile = async (
    libraryPath: string, 
    oldFileName: string, 
    newFileName: string
): Promise<boolean> => {
    try {
        const finalOldName = oldFileName.endsWith('.json') ? oldFileName : `${oldFileName}.json`;
        const finalNewName = newFileName.endsWith('.json') ? newFileName : `${newFileName}.json`;
        
        const oldPath = await join(libraryPath, finalOldName);
        const newPath = await join(libraryPath, finalNewName);
        
        if (!await exists(oldPath)) return false;
        
        if (!await exists(oldPath)) return false;
        
        const content = await readTextFile(oldPath);
        await writeTextFile(newPath, content);
        
        if (oldPath !== newPath) {
            await remove(oldPath);
        }

        // 同步标签映射
        try {
            const tags = await loadAssetTags(libraryPath);
            if (tags[finalOldName]) {
                tags[finalNewName] = tags[finalOldName];
                delete tags[finalOldName];
                await saveAssetTags(libraryPath, tags);
            }
        } catch (e) {
            console.warn('Failed to sync tags during rename', e);
        }

        // 同步治理元数据、受控属性覆盖与版本历史索引
        await syncMetaOnRename(libraryPath, finalOldName, finalNewName);
        await syncFacetOverrideOnRename(libraryPath, finalOldName, finalNewName);
        await syncHistoryIndexOnRename(libraryPath, finalOldName, finalNewName);

        invalidateAssetScanCache();
        return true;
    } catch (error) {
        console.error("Failed to rename asset file", error);
        return false;
    }
};

export const renameAssetIdentity = async (
    libraryPath: string,
    oldFileName: string,
    newBaseName: string
): Promise<{ success: boolean; fileName: string; productName: string }> => {
    try {
        const normalizedBaseName = getAssetBaseName(newBaseName);
        if (!normalizedBaseName) {
            return { success: false, fileName: oldFileName, productName: '' };
        }

        const finalOldName = oldFileName.endsWith('.json') ? oldFileName : `${oldFileName}.json`;
        const finalNewName = toAssetFileName(normalizedBaseName);
        const oldPath = await join(libraryPath, finalOldName);
        const newPath = await join(libraryPath, finalNewName);

        if (!await exists(oldPath)) {
            return { success: false, fileName: finalOldName, productName: normalizedBaseName };
        }

        const content = await readTextFile(oldPath);
        const parsed: AssetFileFormat = JSON.parse(content);
        parsed.productName = normalizedBaseName;
        parsed.updatedAt = new Date().toISOString();
        parsed.parameters = (parsed.parameters || []).map(parameter => ({
            ...parameter,
            productName: normalizedBaseName,
        }));

        await writeTextFile(newPath, JSON.stringify(parsed, null, 2));

        if (oldPath !== newPath) {
            await remove(oldPath);
        }

        try {
            const tags = await loadAssetTags(libraryPath);
            if (tags[finalOldName]) {
                tags[finalNewName] = tags[finalOldName];
                delete tags[finalOldName];
                await saveAssetTags(libraryPath, tags);
            }
        } catch (e) {
            console.warn('Failed to sync tags during unified asset rename', e);
        }

        // 同步治理元数据、受控属性覆盖与版本历史索引
        await syncMetaOnRename(libraryPath, finalOldName, finalNewName);
        await syncFacetOverrideOnRename(libraryPath, finalOldName, finalNewName);
        await syncHistoryIndexOnRename(libraryPath, finalOldName, finalNewName);

        invalidateAssetScanCache();
        return {
            success: true,
            fileName: finalNewName,
            productName: normalizedBaseName,
        };
    } catch (error) {
        console.error('Failed to rename asset identity', error);
        return { success: false, fileName: oldFileName, productName: getAssetBaseName(newBaseName) };
    }
};

export const renameAssetProductName = async (
    libraryPath: string,
    fileName: string,
    newProductName: string
): Promise<boolean> => {
    try {
        const finalFileName = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
        const fullPath = await join(libraryPath, finalFileName);

        if (!await exists(fullPath)) return false;

        const content = await readTextFile(fullPath);
        const parsed: AssetFileFormat = JSON.parse(content);
        const trimmedName = newProductName.trim();
        if (!trimmedName) return false;

        parsed.productName = trimmedName;
        parsed.updatedAt = new Date().toISOString();
        parsed.parameters = (parsed.parameters || []).map(parameter => ({
            ...parameter,
            productName: trimmedName
        }));

        await writeTextFile(fullPath, JSON.stringify(parsed, null, 2));
        invalidateAssetScanCache();
        return true;
    } catch (error) {
        console.error('Failed to rename asset product name', error);
        return false;
    }
};

/**
 * 删除资产库中的文件
 * @param libraryPath 资产库根目录
 * @param fileName 文件名
 */
export const deleteAssetFile = async (libraryPath: string, fileName: string): Promise<boolean> => {
    try {
        const finalFileName = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
        const fullPath = await join(libraryPath, finalFileName);
        
        if (!await exists(fullPath)) return false;
        
        await remove(fullPath);

        // 同步清除标签
        try {
            const tags = await loadAssetTags(libraryPath);
            if (tags[finalFileName]) {
                delete tags[finalFileName];
                await saveAssetTags(libraryPath, tags);
            }
        } catch (e) {
            console.warn('Failed to sync tags during delete', e);
        }

        // 同步清除治理元数据、受控属性覆盖与版本历史索引
        await syncMetaOnDelete(libraryPath, finalFileName);
        await syncFacetOverrideOnDelete(libraryPath, finalFileName);
        await syncHistoryIndexOnDelete(libraryPath, finalFileName);

        invalidateAssetScanCache();
        return true;
    } catch (error) {
        console.error("Failed to delete asset file", error);
        return false;
    }
};

/** 归档子目录（`_` 前缀目录不被扫描，文件保留在盘上可手工找回） */
const ARCHIVE_DIR = '_archive';

/**
 * 彻底删除 = 归档清理：把资产文件移入 _archive/（时间戳前缀防重名），
 * 并清除其标签/治理元数据。仅在用户显式清理时调用（软删除走 setAssetFileMeta）。
 */
export const archiveAssetFile = async (libraryPath: string, fileName: string): Promise<boolean> => {
    try {
        const finalFileName = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
        const fullPath = await join(libraryPath, finalFileName);

        if (!await exists(fullPath)) return false;

        const archiveDir = await join(libraryPath, ARCHIVE_DIR);
        if (!await exists(archiveDir)) {
            await mkdir(archiveDir, { recursive: true });
        }
        const targetPath = await join(archiveDir, `${Date.now()}_${finalFileName}`);
        await rename(fullPath, targetPath);

        // 同步清除标签与治理元数据（与 deleteAssetFile 同口径）
        try {
            const tags = await loadAssetTags(libraryPath);
            if (tags[finalFileName]) {
                delete tags[finalFileName];
                await saveAssetTags(libraryPath, tags);
            }
        } catch (e) {
            console.warn('Failed to sync tags during archive', e);
        }
        await syncMetaOnDelete(libraryPath, finalFileName);
        await syncFacetOverrideOnDelete(libraryPath, finalFileName);
        await syncHistoryIndexOnDelete(libraryPath, finalFileName);

        invalidateAssetScanCache();
        return true;
    } catch (error) {
        console.error('Failed to archive asset file', error);
        return false;
    }
};

/**
 * 批量彻底删除（归档至 _archive/）：一次读写清理全部标签/元数据/受控属性覆盖/历史索引，
 * 避免循环调用 archiveAssetFile 造成 N×4 次全量旁路 IO。
 */
export const batchArchiveAssetFiles = async (
    libraryPath: string,
    fileNames: string[],
): Promise<{ archived: string[]; failed: string[] }> => {
    const normalized = Array.from(new Set(fileNames.map(n => (n.endsWith('.json') ? n : `${n}.json`))));
    if (normalized.length === 0) return { archived: [], failed: [] };

    const archiveDir = await join(libraryPath, ARCHIVE_DIR);
    if (!await exists(archiveDir)) {
        await mkdir(archiveDir, { recursive: true });
    }

    const archived: string[] = [];
    const failed: string[] = [];
    const stamp = Date.now();
    for (let i = 0; i < normalized.length; i++) {
        const name = normalized[i];
        try {
            const fullPath = await join(libraryPath, name);
            if (!await exists(fullPath)) {
                archived.push(name);
                continue;
            }
            const targetPath = await join(archiveDir, `${stamp}_${i}_${name}`);
            await rename(fullPath, targetPath);
            archived.push(name);
        } catch (e) {
            console.error('批量归档失败', name, e);
            failed.push(name);
        }
    }

    if (archived.length > 0) {
        const archivedSet = new Set(archived);
        try {
            const tags = await loadAssetTags(libraryPath);
            let changed = false;
            archivedSet.forEach(n => { if (tags[n]) { delete tags[n]; changed = true; } });
            if (changed) await saveAssetTags(libraryPath, tags);
        } catch (e) {
            console.warn('批量归档同步标签失败', e);
        }
        try {
            const meta = await loadAssetMeta(libraryPath);
            let changed = false;
            archivedSet.forEach(n => { if (meta[n]) { delete meta[n]; changed = true; } });
            if (changed) await saveAssetMeta(libraryPath, meta);
        } catch (e) {
            console.warn('批量归档同步元数据失败', e);
        }
        try {
            const facets = await loadFacetValues(libraryPath);
            let changed = false;
            archivedSet.forEach(n => { if (facets.assetLevel[n]) { delete facets.assetLevel[n]; changed = true; } });
            if (changed) await saveFacetValues(libraryPath, facets);
        } catch (e) {
            console.warn('批量归档同步受控属性失败', e);
        }
        for (const n of archived) {
            await syncHistoryIndexOnDelete(libraryPath, n);
        }
        invalidateAssetScanCache();
    }

    return { archived, failed };
};

// ==================== 标签管理 ====================

const TAGS_FILE = '_asset_tags.json';

/**
 * 加载资产标签映射
 */
export const loadAssetTags = async (libraryPath: string): Promise<Record<string, string[]>> => {
    try {
        const fullPath = await join(libraryPath, TAGS_FILE);
        if (!await exists(fullPath)) return {};
        const content = await readTextFile(fullPath);
        return JSON.parse(content) as Record<string, string[]>;
    } catch (error) {
        console.error('Failed to load asset tags', error);
        return {};
    }
};

/**
 * 保存整个标签映射
 */
export const saveAssetTags = async (libraryPath: string, tags: Record<string, string[]>): Promise<void> => {
    try {
        const fullPath = await join(libraryPath, TAGS_FILE);
        await writeTextFile(fullPath, JSON.stringify(tags, null, 2));
    } catch (error) {
        console.error('Failed to save asset tags', error);
    }
};

/**
 * 设置单个资产的标签并持久化
 */
export const setAssetFileTags = async (libraryPath: string, fileName: string, fileTags: string[]): Promise<void> => {
    const tags = await loadAssetTags(libraryPath);
    if (fileTags.length === 0) {
        delete tags[fileName];
    } else {
        tags[fileName] = fileTags;
    }
    await saveAssetTags(libraryPath, tags);
};

/**
 * 批量为多个资产追加标签。普通标签合并去重；互斥组标签替换组内已有标签
 * （exclusiveGroupTags 由调用方从标签分组配置解析，见 assetTagGroups.getExclusiveGroupTagSets）。
 * 一次读盘、一次写盘，避免逐个 setAssetFileTags 造成的 N 次整文件读写。
 * @returns 更新后的完整标签映射（以盘上最新数据为准，供调用方回写 UI）
 */
export const batchAddAssetTags = async (
    libraryPath: string,
    fileNames: string[],
    tagsToAdd: string[],
    exclusiveGroupTags?: string[][]
): Promise<Record<string, string[]>> => {
    const tags = await loadAssetTags(libraryPath);
    const updates = buildBatchTagUpdates(tags, fileNames, tagsToAdd, { exclusiveGroupTags });
    if (Object.keys(updates).length > 0) {
        await saveAssetTags(libraryPath, { ...tags, ...updates });
        return { ...tags, ...updates };
    }
    return tags;
};

// ==================== 治理元数据（历史/废弃/组名） ====================

export const META_FILE = '_asset_meta.json';

/** 单个资产的治理标注（旁路存储在 META_FILE，不写入资产 JSON 本体） */
export interface AssetGovernanceMeta {
    /** @deprecated 已退役（ADR-0003）：仅一次性迁移时读取/清理遗留数据，新代码勿读写 */
    isPrimary?: boolean;
    /** 状态标记：历史版本 / 废弃（只打标，不隐藏、不移动文件） */
    status?: 'superseded' | 'deprecated';
    /** 分组显示名覆盖：文件名正确但推导会剥离品牌前缀时（白犀牛R3→R3），仅影响组头展示，不影响归组 */
    groupName?: string;
    /**
     * 实例级显示别名（见 docs/plans/2026-10-13-asset-alias-design.md）：
     * 仅覆盖展示，**不参与归组**（与 groupName 正交）、**不参与身份键**（ADR-0002）、不改文件名与 JSON 本体。
     * 自身无别名时，显示层沿身份键从同车其他版本继承（读取时解析，不落盘）。
     */
    alias?: string;
    note?: string;
}

export type AssetMetaMap = Record<string, AssetGovernanceMeta>;

/** 加载治理元数据映射（文件不存在/损坏时返回空表） */
export const loadAssetMeta = async (libraryPath: string): Promise<AssetMetaMap> => {
    try {
        const fullPath = await join(libraryPath, META_FILE);
        if (!await exists(fullPath)) return {};
        const content = await readTextFile(fullPath);
        return JSON.parse(content) as AssetMetaMap;
    } catch (error) {
        console.error('Failed to load asset meta', error);
        return {};
    }
};

/** 保存整个治理元数据映射 */
export const saveAssetMeta = async (libraryPath: string, meta: AssetMetaMap): Promise<void> => {
    try {
        const fullPath = await join(libraryPath, META_FILE);
        await writeTextFile(fullPath, JSON.stringify(meta, null, 2));
    } catch (error) {
        console.error('Failed to save asset meta', error);
    }
};

/**
 * 更新单个资产的治理元数据并持久化
 * @param patch null 表示清除该文件的全部治理标注
 */
export const setAssetFileMeta = async (
    libraryPath: string,
    fileName: string,
    patch: AssetGovernanceMeta | null
): Promise<void> => {
    const meta = await loadAssetMeta(libraryPath);
    if (patch === null || Object.keys(patch).length === 0) {
        delete meta[fileName];
    } else {
        meta[fileName] = { ...(meta[fileName] || {}), ...patch };
    }
    await saveAssetMeta(libraryPath, meta);
};

/**
 * 设置/清除实例级显示别名（见 docs/plans/2026-10-13-asset-alias-design.md）。
 * 空串/null → 清除该字段（回落继承/组名/派生名）；不传其它 meta 字段则不触碰（patch 合并）。
 * 仅改显示，不动文件名与资产 JSON 本体，不参与归组与身份键。
 */
export const setAssetAlias = async (
    libraryPath: string,
    fileName: string,
    alias: string | null | undefined
): Promise<void> => {
    const meta = await loadAssetMeta(libraryPath);
    const existing = meta[fileName];
    const trimmed = (alias ?? '').trim();

    if (!trimmed) {
        // 清除：无其他标注则整条删除，否则仅摘掉 alias 字段
        if (!existing) return;
        const { alias: _drop, ...rest } = existing;
        void _drop;
        if (Object.keys(rest).length === 0) delete meta[fileName];
        else meta[fileName] = rest;
    } else {
        meta[fileName] = { ...(existing || {}), alias: trimmed };
    }
    await saveAssetMeta(libraryPath, meta);
};

/**
 * 批量设置/清除实例级显示别名：一次读盘 + 一次写盘，替代循环调用 setAssetAlias 的 N×2 次全量 IO。
 */
export const batchSetAssetAlias = async (
    libraryPath: string,
    entries: Array<{ fileName: string; alias: string | null | undefined }>,
): Promise<void> => {
    if (entries.length === 0) return;
    const meta = await loadAssetMeta(libraryPath);
    let changed = false;
    for (const { fileName, alias } of entries) {
        const existing = meta[fileName];
        const trimmed = (alias ?? '').trim();
        if (!trimmed) {
            if (!existing || existing.alias === undefined) continue;
            const { alias: _drop, ...rest } = existing;
            void _drop;
            if (Object.keys(rest).length === 0) delete meta[fileName];
            else meta[fileName] = rest;
            changed = true;
        } else if (existing?.alias !== trimmed) {
            meta[fileName] = { ...(existing || {}), alias: trimmed };
            changed = true;
        }
    }
    if (changed) {
        await saveAssetMeta(libraryPath, meta);
    }
};

/** 重命名资产时同步迁移治理元数据（与标签同步同款逻辑） */
const syncMetaOnRename = async (libraryPath: string, oldName: string, newName: string): Promise<void> => {
    try {
        const meta = await loadAssetMeta(libraryPath);
        if (meta[oldName]) {
            meta[newName] = meta[oldName];
            delete meta[oldName];
            await saveAssetMeta(libraryPath, meta);
        }
    } catch (e) {
        console.warn('Failed to sync meta during rename', e);
    }
};

/** 删除资产时同步清除治理元数据 */
const syncMetaOnDelete = async (libraryPath: string, fileName: string): Promise<void> => {
    try {
        const meta = await loadAssetMeta(libraryPath);
        if (meta[fileName]) {
            delete meta[fileName];
            await saveAssetMeta(libraryPath, meta);
        }
    } catch (e) {
        console.warn('Failed to sync meta during delete', e);
    }
};

/** 重命名资产时同步迁移受控属性覆盖（_facet_values.json assetLevel） */
const syncFacetOverrideOnRename = async (libraryPath: string, oldName: string, newName: string): Promise<void> => {
    try {
        const facets = await loadFacetValues(libraryPath);
        if (facets.assetLevel[oldName]) {
            facets.assetLevel[newName] = facets.assetLevel[oldName];
            delete facets.assetLevel[oldName];
            await saveFacetValues(libraryPath, facets);
        }
    } catch (e) {
        console.warn('Failed to sync facet overrides during rename', e);
    }
};

/** 删除/归档资产时同步清除受控属性覆盖 */
const syncFacetOverrideOnDelete = async (libraryPath: string, fileName: string): Promise<void> => {
    try {
        const facets = await loadFacetValues(libraryPath);
        if (facets.assetLevel[fileName]) {
            delete facets.assetLevel[fileName];
            await saveFacetValues(libraryPath, facets);
        }
    } catch (e) {
        console.warn('Failed to sync facet overrides during delete', e);
    }
};

/**
 * 扫描对账：清理 _asset_tags.json / _asset_meta.json / _facet_values.json / _history/_index.json
 * 中指向已不存在文件的悬空条目（应用外手工删除/移动文件产生）。仅在发现悬空键时写盘。
 */
export const reconcileSidecarEntries = async (
    libraryPath: string,
    aliveFileNames: string[]
): Promise<void> => {
    const alive = new Set(aliveFileNames.map(n => (n.endsWith('.json') ? n : `${n}.json`)));
    try {
        const tags = await loadAssetTags(libraryPath);
        const danglingTags = Object.keys(tags).filter(k => !alive.has(k));
        if (danglingTags.length > 0) {
            danglingTags.forEach(k => delete tags[k]);
            await saveAssetTags(libraryPath, tags);
        }
    } catch (e) {
        console.warn('Failed to reconcile asset tags', e);
    }
    try {
        const meta = await loadAssetMeta(libraryPath);
        const danglingMeta = Object.keys(meta).filter(k => !alive.has(k));
        if (danglingMeta.length > 0) {
            danglingMeta.forEach(k => delete meta[k]);
            await saveAssetMeta(libraryPath, meta);
        }
    } catch (e) {
        console.warn('Failed to reconcile asset meta', e);
    }
    try {
        const facets = await loadFacetValues(libraryPath);
        const danglingFacets = Object.keys(facets.assetLevel).filter(k => !alive.has(k));
        if (danglingFacets.length > 0) {
            danglingFacets.forEach(k => delete facets.assetLevel[k]);
            await saveFacetValues(libraryPath, facets);
        }
    } catch (e) {
        console.warn('Failed to reconcile facet overrides', e);
    }
    await reconcileHistoryIndex(libraryPath, alive);
};
