import { ApiOutlined, FileSearchOutlined, FolderOutlined, BarChartOutlined, MobileOutlined, BgColorsOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { SettingsSection } from '../../store/settingsStore';

/**
 * 设置面板的分类（设计文档 §4；2026-10-15 增「快捷键」）。
 *
 * 边界卡在「系统 / 环境相关」：字段与词表属业务域，已有顶级导航位，不在此列。
 */
export interface SectionMeta {
    key: SettingsSection;
    label: string;
    subtitle: string;
    icon: React.ReactNode;
}

export const SETTINGS_SECTIONS: SectionMeta[] = [
    {
        key: 'appearance',
        label: '外观',
        subtitle: '主题模式与全局界面字号',
        icon: <BgColorsOutlined />,
    },
    {
        key: 'paths',
        label: '路径与位置',
        subtitle: '资产库与法规标准库的本地存放目录',
        icon: <FolderOutlined />,
    },
    {
        key: 'regulationOcr',
        label: '法规正文解析',
        subtitle: '百度文档解析凭据、自动队列与本月免费额度',
        icon: <FileSearchOutlined />,
    },
    {
        key: 'shortcuts',
        label: '快捷键',
        subtitle: '全应用键盘快捷键与冲突检测',
        icon: <ThunderboltOutlined />,
    },
    {
        key: 'mobile',
        label: '手机查看',
        subtitle: '只读服务、中继通道与已配对设备管理',
        icon: <MobileOutlined />,
    },
    {
        key: 'agent',
        label: 'Agent 接入',
        subtitle: '一句话让其他 AI Agent 接入 VPW（MCP + Skill）',
        icon: <ApiOutlined />,
    },
    {
        key: 'data',
        label: '数据与危险操作',
        subtitle: '本地缓存占用、数据目录与重置',
        icon: <BarChartOutlined />,
    },
];
