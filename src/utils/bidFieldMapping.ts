// 投标字段关联映射（智能填报 · 多车取数模式）
// 一个方案 = 多条规则；一条规则 = 投标目标字段 → 1..N 个系统来源字段 + 组合模板
// 持久化到资产库目录 custom_bid_field_mappings.json（仿 custom_fields.json 模式）
import { loadCustomConfig } from './assetManager';
import { writeTextFile } from '@tauri-apps/plugin-fs';
import { join } from '@tauri-apps/api/path';
import {
    BID_FIELD_MAPPINGS_FILE,
    createDefaultBidScheme,
    normalizeBidMappingsConfig,
    type BidMappingScheme,
    type BidMappingsConfig,
} from './bidFieldMappingPure';

export * from './bidFieldMappingPure';

let cachedSchemes: BidMappingScheme[] = [createDefaultBidScheme()];

/**
 * 从资产库目录加载（或重载）字段关联方案；无有效文件时回退内置默认方案
 */
export const reloadBidMappings = async (libraryPath: string): Promise<void> => {
    if (!libraryPath) return;
    try {
        const config = await loadCustomConfig<BidMappingsConfig>(libraryPath, BID_FIELD_MAPPINGS_FILE);
        const schemes = config ? normalizeBidMappingsConfig(config) : null;
        cachedSchemes = schemes ?? [createDefaultBidScheme()];
    } catch (e) {
        console.error('动态加载 custom_bid_field_mappings.json 失败', e);
    }
};

export const getBidSchemesSync = (): BidMappingScheme[] => cachedSchemes;
export const getBidSchemeByIdSync = (id: string): BidMappingScheme | undefined =>
    cachedSchemes.find((scheme) => scheme.id === id);

/**
 * 保存方案列表到资产库目录。写入成功后由调用方触发 reloadBidMappings + 版本号 bump
 */
export const saveBidMappingsConfig = async (
    libraryPath: string,
    schemes: BidMappingScheme[]
): Promise<boolean> => {
    try {
        const filePath = await join(libraryPath, BID_FIELD_MAPPINGS_FILE);
        await writeTextFile(filePath, JSON.stringify({ schemes }, null, 2));
        return true;
    } catch (e) {
        console.error('保存 custom_bid_field_mappings.json 失败', e);
        return false;
    }
};
