/**
 * 全应用文案与术语单一事实源（对齐 CONTEXT.md 领域术语与 AGENTS.md 文案规范）。
 *
 * 原则：
 * 1. 面向用户的文案不暴露内部实现（内部文件名、存储机制、底层框架词）。
 * 2. 同一个动作 / 概念在全应用只用一种叫法（如「工作集」「导出 CSV」「确认」）。
 * 3. 平台相关名词（访达/文件资源管理器、废纸篓/回收站）按运行平台自动切换。
 */

export const IS_MAC =
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

/** 平台相关文案 */
export const PLATFORM_COPY = {
    fileManagerName: IS_MAC ? '访达' : '文件资源管理器',
    revealInFileManager: IS_MAC ? '在访达中显示' : '在文件资源管理器中显示',
    trashName: IS_MAC ? '废纸篓' : '回收站',
    moveToTrash: IS_MAC ? '移入废纸篓' : '移入回收站',
    trayName: IS_MAC ? '顶部菜单栏' : '系统托盘',
    dockName: IS_MAC ? '程序坞（Dock）' : '任务栏',
} as const;

/** 领域核心术语（对齐 CONTEXT.md） */
export const DOMAIN_TERMS = {
    asset: '资产',
    assetPool: '车型资产',
    assetLibrary: '资产库',
    vehicleGroup: '车型组',
    vehicleFamily: '车型族群',
    workspace: '工作集',
    manufacturer: '主机厂',
    batteryBrand: '电池品牌',
    announceNo: '公告号',
    announcementCenter: '公告中心',
    announcementRecord: '公告记录',
    announcementCompare: '公告比对',
    regulationLibrary: '法规标准',
    regulationRecord: '法规记录',
    vocabulary: '词表',
    keyVehicle: '关键车型',
    latestVersion: '每车最新版',
} as const;

/** 标准操作与确认文案（`<动作> <格式>` 两段式） */
export const ACTION_COPY = {
    confirm: '确认',
    cancel: '取消',
    close: '关闭',
    save: '保存',
    saving: '保存中…',
    saved: '已保存',
    delete: '删除',
    restore: '恢复',
    refresh: '刷新',
    clear: '清空',
    clearFilters: '清除筛选',
    openSettings: '去设置',
    exportCsv: '导出 CSV',
    copyCsv: '复制 CSV',
    exportExcel: '导出 Excel',
    exportPdf: '导出 PDF',
    importExcel: '导入 Excel',
    copied: '已复制到剪贴板',
    copyFailed: '复制失败，请检查剪贴板权限后重试',
} as const;

/** 通用空状态 / 提示文案 */
export const EMPTY_COPY = {
    noData: '暂无数据',
    noMatch: '没有匹配的结果',
    noMatchHint: '试试调整搜索词或清除筛选条件',
} as const;
