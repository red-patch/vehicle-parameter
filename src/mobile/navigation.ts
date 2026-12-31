import type { ResolvedMobileAsset } from './assetHelpers';
import { matchesSearchTokens, tokenizeSearchQuery } from './searchHelpers';
import type { MobileLabId, MobileRouteState } from './storage';
import type { MobileAnnouncementInfo, MobileRegulationRecord } from './types';

export const MAX_QSEARCH_ASSETS = 20;
export const MAX_QSEARCH_ANNOUNCEMENTS = 12;
export const MAX_QSEARCH_REGULATIONS = 12;

export interface MobileLabMeta {
    id: MobileLabId;
    name: string;
    shortName: string;
    group: 'design' | 'engineering';
    batch: 1 | 2;
    description: string;
    keywords: string[];
    needsWideHint: boolean;
}

export const MOBILE_LABS: readonly MobileLabMeta[] = [
    {
        id: 'dock-fit',
        name: '月台适配仿真',
        shortName: '月台适配',
        group: 'design',
        batch: 1,
        description: '液压尾板与月台搭接、动态干涉与通行仿真',
        keywords: ['月台', '尾板', '搭接', '干涉', '登高台', 'dock'],
        needsWideHint: true,
    },
    {
        id: 'dynamics',
        name: '动力制动选型',
        shortName: '动力制动',
        group: 'design',
        batch: 1,
        description: '驱动爬坡、制动距离、可行域分析与反向选型',
        keywords: ['动力', '制动', '爬坡', '电机', '扭矩', 'dynamics'],
        needsWideHint: true,
    },
    {
        id: 'battery',
        name: '电池续航估算',
        shortName: '电池续航',
        group: 'design',
        batch: 1,
        description: '多工况续航测算、低压功耗与反向电量选型',
        keywords: ['电池', '续航', '电量', '功耗', 'cltc', 'battery'],
        needsWideHint: true,
    },
    {
        id: 'turning',
        name: '转弯半径画板',
        shortName: '转弯半径',
        group: 'design',
        batch: 1,
        description: '转向运动学画板、掉头转弯场景与法规校核',
        keywords: ['转弯', '半径', '转向', '掉头', '通道', 'turning'],
        needsWideHint: true,
    },
    {
        id: 'designer',
        name: '整车概念设计',
        shortName: '整车设计',
        group: 'design',
        batch: 1,
        description: '2D/3D 概念设计，推演尺寸、盲区与装载空间',
        keywords: ['整车', '设计', '3d', '盲区', '装载', '尺寸', 'designer'],
        needsWideHint: true,
    },
    {
        id: 'cargo-box',
        name: '货箱开门与空间设计',
        shortName: '货箱设计',
        group: 'design',
        batch: 2,
        description: '开门方案、内部空间测量、整车底盘预览与多方案对比',
        keywords: ['货箱', '飞翼', '管货槽', '开门', '容积', 'cargo'],
        needsWideHint: true,
    },
    {
        id: 'adas-scenario',
        name: '智驾场景图谱',
        shortName: '智驾场景',
        group: 'design',
        batch: 2,
        description: '参数化智驾场景图谱、多变体对比与方案导出',
        keywords: ['智驾', '场景', 'adas', '传感器', '图谱'],
        needsWideHint: true,
    },
    {
        id: 'bom',
        name: '整车 BOM 成本',
        shortName: '整车 BOM',
        group: 'engineering',
        batch: 2,
        description: '单车成本桥、多轮报价对比与降本沙盘',
        keywords: ['bom', '成本', '报价', '降本', '物料'],
        needsWideHint: true,
    },
    {
        id: 'process',
        name: '结构工艺图谱',
        shortName: '结构工艺',
        group: 'engineering',
        batch: 2,
        description: '安装结构图谱、开模成本测算与标准件库',
        keywords: ['结构', '工艺', '开模', '标准件', 'process'],
        needsWideHint: true,
    },
];

const LAB_MAP = new Map<MobileLabId, MobileLabMeta>(MOBILE_LABS.map((l) => [l.id, l]));

export const ASSET_LAB_OPTIONS: ReadonlyArray<{ id: MobileLabId; label: string }> = [
    { id: 'dock-fit', label: '月台适配' },
    { id: 'cargo-box', label: '货箱设计' },
    { id: 'dynamics', label: '动力制动' },
    { id: 'battery', label: '电池续航' },
    { id: 'turning', label: '转弯半径' },
    { id: 'designer', label: '整车设计' },
];

export function getLabMeta(id: MobileLabId): MobileLabMeta {
    return LAB_MAP.get(id) ?? MOBILE_LABS[0];
}

export function getRouteLabel(route: MobileRouteState, isSplit: boolean): string {
    if (route.space === 'survey') return '现场调研';
    if (route.space === 'labs') return getLabMeta(route.activeLab).shortName;
    if (route.lookupView === 'assets') return '车型';
    if (route.lookupView === 'compare') return '对比';
    if (!isSplit) return '资料';
    return route.lookupView === 'announcements' ? '公告' : '法规';
}

export function getRouteRecentEntry(route: MobileRouteState): {
    key: string;
    space: MobileRouteState['space'];
    lookupView?: MobileRouteState['lookupView'];
    labId?: MobileLabId;
    label: string;
} {
    if (route.space === 'survey') {
        return { key: 'survey', space: 'survey', label: '现场调研' };
    }
    if (route.space === 'labs') {
        const meta = getLabMeta(route.activeLab);
        return { key: `lab:${meta.id}`, space: 'labs', labId: meta.id, label: meta.shortName };
    }
    if (route.lookupView === 'assets') {
        return { key: 'lookup:assets', space: 'lookup', lookupView: 'assets', label: '车型资产' };
    }
    if (route.lookupView === 'compare') {
        return { key: 'lookup:compare', space: 'lookup', lookupView: 'compare', label: '参数对比' };
    }
    if (route.lookupView === 'announcements') {
        return {
            key: 'lookup:announcements',
            space: 'lookup',
            lookupView: 'announcements',
            label: '公告中心',
        };
    }
    return {
        key: 'lookup:regulations',
        space: 'lookup',
        lookupView: 'regulations',
        label: '法规标准',
    };
}

export interface GlobalQuickSearchInput {
    query: string;
    resolvedAssets: ResolvedMobileAsset[];
    announcements: MobileAnnouncementInfo[];
    regulations: MobileRegulationRecord[];
    labs?: readonly MobileLabMeta[];
}

export interface GlobalQuickSearchResults {
    assets: ResolvedMobileAsset[];
    announcements: MobileAnnouncementInfo[];
    regulations: MobileRegulationRecord[];
    labs: MobileLabMeta[];
}

export function buildGlobalQuickSearchResults({
    query,
    resolvedAssets,
    announcements,
    regulations,
    labs = MOBILE_LABS,
}: GlobalQuickSearchInput): GlobalQuickSearchResults {
    const tokens = tokenizeSearchQuery(query);
    if (tokens.length === 0) {
        return {
            assets: [],
            announcements: [],
            regulations: [],
            labs: labs.slice(0, 6),
        };
    }

    const matchedAssets: ResolvedMobileAsset[] = [];
    for (const r of resolvedAssets) {
        const hay = [
            r.displayName,
            r.asset.productName,
            r.asset.vehicleModel,
            r.manufacturer,
            r.vehicleFamily,
            r.batteryBrand,
            r.capacityLabel,
            ...r.asset.announceNos,
            ...r.asset.admissionNos,
        ]
            .filter(Boolean)
            .join(' ');
        if (matchesSearchTokens(hay, tokens)) {
            matchedAssets.push(r);
            if (matchedAssets.length >= MAX_QSEARCH_ASSETS) break;
        }
    }

    const matchedAnnouncements: MobileAnnouncementInfo[] = [];
    for (const item of announcements) {
        const hay = [item.announceNo, item.vehicleName, item.batch]
            .filter(Boolean)
            .join(' ');
        if (matchesSearchTokens(hay, tokens)) {
            matchedAnnouncements.push(item);
            if (matchedAnnouncements.length >= MAX_QSEARCH_ANNOUNCEMENTS) break;
        }
    }

    const matchedRegulations: MobileRegulationRecord[] = [];
    for (const reg of regulations) {
        const hay = [reg.standardNo, reg.year, reg.title, reg.level, ...reg.domains]
            .filter(Boolean)
            .join(' ');
        if (matchesSearchTokens(hay, tokens)) {
            matchedRegulations.push(reg);
            if (matchedRegulations.length >= MAX_QSEARCH_REGULATIONS) break;
        }
    }

    const matchedLabs = labs.filter((lab) => {
        const hay = [lab.name, lab.shortName, lab.description, ...lab.keywords].join(' ');
        return matchesSearchTokens(hay, tokens);
    });

    return {
        assets: matchedAssets,
        announcements: matchedAnnouncements,
        regulations: matchedRegulations,
        labs: matchedLabs,
    };
}
