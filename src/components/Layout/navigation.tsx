import type { ReactNode } from 'react';
import { DatabaseOutlined, DiffOutlined, FormOutlined, SafetyCertificateOutlined, GlobalOutlined, BookOutlined, CameraOutlined, CarOutlined, InboxOutlined, LineChartOutlined, ThunderboltOutlined, CompassOutlined, BorderBottomOutlined, NodeIndexOutlined, ApartmentOutlined, AccountBookOutlined, ToolOutlined, ControlOutlined } from '@ant-design/icons';
import { ENABLE_PROCESS_GUIDE } from '../../constants/featureFlags';

interface NavItem {
    key: string;
    label: string;
    description: string;
    icon: ReactNode;
    keywords?: string;
}

interface NavGroup {
    id: string;
    label: string;
    items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
    {
        id: 'workflow',
        label: '参数与资产',
        items: [
            { key: 'pool', keywords: '导入车型 Excel CSV 选车', icon: <DatabaseOutlined />, label: '车型资产', description: '管理本地车型库，支持筛选、分组与加入对比' },
            { key: 'compare', keywords: '版本对比 参数比较', icon: <DiffOutlined />, label: '参数对比', description: '多款车型横向对比，或核查同车版本差异' },
            { key: 'fill', keywords: '招标 填表', icon: <FormOutlined />, label: '智能填报', description: '按招标或模板表自动匹配车型参数并导出' },
            { key: 'purify', keywords: '数据清洗 修复', icon: <SafetyCertificateOutlined />, label: '数据体检', description: '检查参数缺失与枚举规范，支持人工精校' },
        ],
    },
    {
        id: 'library',
        label: '合规资料',
        items: [
            { key: 'announcement', keywords: '公告号 归档', icon: <GlobalOutlined />, label: '公告中心', description: '查询与归档工信部公告，并与车型参数比对' },
            { key: 'regulation', icon: <BookOutlined />, label: '法规标准', description: '管理国标、行标与政策，支持官网核验与摘录' },
            { key: 'field-survey', keywords: '拍照 采集 录音', icon: <CameraOutlined />, label: '现场调研', description: '归档现场照片、视频与录音，整理标注并准备调研报告' },
        ],
    },
    {
        id: 'design',
        label: '设计与仿真',
        items: [
            { key: 'designer', keywords: '整车布置 盲区', icon: <CarOutlined />, label: '整车设计', description: '2D/3D 概念设计，推演尺寸、盲区与装载' },
            { key: 'cargo-box', keywords: '门洞 飞翼 剖面 货厢 容积 管货槽 图纸', icon: <InboxOutlined />, label: '货箱设计', description: '测量门洞与箱内空间，比较开门方案，生成剖面图纸' },
            { key: 'dynamics', icon: <LineChartOutlined />, label: '动力制动', description: '分析驱动爬坡、制动距离、可行域与反向选型' },
            { key: 'battery', keywords: '能耗 续驶里程', icon: <ThunderboltOutlined />, label: '电池续航', description: '多工况续航估算、低压功耗与反向电量选型' },
            { key: 'turning', keywords: '转向', icon: <CompassOutlined />, label: '转弯半径', description: '转向运动学画板、掉头转弯场景与法规校核' },
            { key: 'dock-fit', keywords: '尾板 装卸 搭板', icon: <BorderBottomOutlined />, label: '月台适配', description: '液压尾板与月台搭接、动态干涉与通行仿真' },
            { key: 'adas-scenario', keywords: 'ADAS 辅助驾驶', icon: <NodeIndexOutlined />, label: '智驾场景', description: '参数化智驾场景图谱、多变体对比与方案导出' },
            { key: 'urban-delivery', keywords: '城配 物流 运输链路 运力 场景库 配送 无人车切入', icon: <ApartmentOutlined />, label: '城配场景', description: '城配运输链路、现用运力构型、运营对比与无人车切入评估' },
        ],
    },
    {
        id: 'engineering',
        label: '工程与成本',
        items: [
            { key: 'bom', keywords: '物料清单 成本', icon: <AccountBookOutlined />, label: '整车 BOM', description: '单车成本桥、多轮报价对比与降本沙盘' },
            ...(ENABLE_PROCESS_GUIDE
                ? [{ key: 'process', icon: <ToolOutlined />, label: '结构工艺', description: '安装结构图谱、开模成本测算与标准件库' }]
                : []),
        ],
    },
];

export const CONFIG_NAV_ITEM: NavItem = {
    key: 'dict', keywords: '词表 字典',
    icon: <ControlOutlined />,
    label: '字段与规则',
    description: '维护枚举、核心字段、标签分组与导出格式',
};

export const MODULES = [...NAV_GROUPS.flatMap(group => group.items), CONFIG_NAV_ITEM];

export function matchModules(query: string) {
    const normalized = (s: string) => s.toLowerCase().replace(/\s+/g, '');
    const term = normalized(query);
    if (!term) return MODULES;
    const names = MODULES.filter(item => normalized(item.label).includes(term));
    // 单字符仅查模块名，避免短车型代号被用途说明淹没。
    return term.length < 2 ? names : names.concat(MODULES.filter(item =>
        !names.includes(item) && [item.keywords ?? '', item.description].some(text => normalized(text).includes(term))
    ));
}
