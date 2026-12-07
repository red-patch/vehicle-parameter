import { readTextFile, writeTextFile, exists, mkdir, copyFile, readDir } from '@tauri-apps/plugin-fs';
import { join } from '@tauri-apps/api/path';
import { normalizeOtherParams } from './announcementParamParse';
import {
    ANNOUNCEMENT_DIR_NAME,
    parseAnnouncementBaseName,
    validateAnnouncementRecord,
    type AnnouncementInfo,
    type AnnouncementRecord,
} from './announcementPure';

export * from './announcementPure';

// ==================== IO（Tauri 优先，Web/测试回退 JS 实现） ====================

const isTauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export const getAnnouncementDir = (libraryPath: string): Promise<string> =>
    join(libraryPath, ANNOUNCEMENT_DIR_NAME);

const ensureAnnouncementDir = async (libraryPath: string): Promise<string> => {
    const dir = await getAnnouncementDir(libraryPath);
    if (!(await exists(dir))) {
        await mkdir(dir, { recursive: true });
    }
    return dir;
};

export const readAnnouncementRecord = async (
    libraryPath: string,
    jsonFile: string,
): Promise<AnnouncementRecord | null> => {
    try {
        const fullPath = await join(libraryPath, ANNOUNCEMENT_DIR_NAME, jsonFile);
        if (!(await exists(fullPath))) return null;
        const record = validateAnnouncementRecord(JSON.parse(await readTextFile(fullPath)));
        if (!record) return null;
        // 读时归一：「其它」整格拆成子项（旧记录/迁移记录没拆过，读取即自愈；幂等）
        return { ...record, parameters: normalizeOtherParams(record.parameters) };
    } catch (e) {
        console.error('Failed to read announcement record', jsonFile, e);
        return null;
    }
};

/** 写入公告记录 JSON（目录不存在则创建） */
export const writeAnnouncementRecord = async (
    libraryPath: string,
    jsonName: string,
    record: AnnouncementRecord,
): Promise<string> => {
    const dir = await ensureAnnouncementDir(libraryPath);
    const fullPath = await join(dir, jsonName);
    await writeTextFile(fullPath, JSON.stringify(record, null, 2));
    return fullPath;
};

/**
 * 把 PDF 复制进归档目录。源文件已在归档目录内（孤儿认领/改名）时：
 * 同名跳过复制；异名复制后由调用方决定是否清理源文件。
 */
export const importPdfToArchive = async (
    libraryPath: string,
    sourcePath: string,
    pdfName: string,
): Promise<{ skipped: boolean; targetPath: string }> => {
    const dir = await ensureAnnouncementDir(libraryPath);
    const targetPath = await join(dir, pdfName);
    const samePlace = sourcePath === targetPath;
    if (!samePlace) {
        await copyFile(sourcePath, targetPath);
    }
    return { skipped: samePlace, targetPath };
};

/**
 * 扫描公告归档目录。Tauri 走 Rust 命令（读+解析全在线程池）；Web/测试回退 JS 实现。
 */
export const scanAnnouncements = async (libraryPath: string): Promise<AnnouncementInfo[]> => {
    if (!libraryPath) return [];
    if (isTauri()) {
        try {
            const { invoke } = await import('@tauri-apps/api/core');
            return await invoke<AnnouncementInfo[]>('scan_announcements', { path: libraryPath });
        } catch (e) {
            console.warn('scan_announcements 失败，回退 JS 实现', e);
        }
    }
    return scanAnnouncementsJs(libraryPath);
};

const scanAnnouncementsJs = async (libraryPath: string): Promise<AnnouncementInfo[]> => {
    const dir = await getAnnouncementDir(libraryPath);
    if (!(await exists(dir))) return [];
    const entries = await readDir(dir);
    const jsonNames = entries
        .map(e => e.name)
        .filter((n): n is string => !!n && n.endsWith('.json') && !n.startsWith('_'));
    const pdfSet = new Set(
        entries.map(e => e.name).filter((n): n is string => !!n && n.toLowerCase().endsWith('.pdf')),
    );

    const infos: AnnouncementInfo[] = [];
    const claimedPdfs = new Set<string>();
    for (const jsonName of jsonNames) {
        try {
            const content = await readTextFile(await join(dir, jsonName));
            const record = validateAnnouncementRecord(JSON.parse(content));
            if (!record) continue;
            let pdfFile = record.pdfFile;
            const sameBasePdf = `${jsonName.slice(0, -'.json'.length)}.pdf`;
            if (!pdfFile && pdfSet.has(sameBasePdf)) {
                pdfFile = sameBasePdf; // 自愈：记录未写 pdfFile 但同名 PDF 在盘上
            }
            if (pdfFile) claimedPdfs.add(pdfFile);
            infos.push({
                jsonFile: jsonName,
                announceNo: record.announceNo,
                batch: record.batch || null,
                vehicleName: record.vehicleName || null,
                importedAt: record.importedAt || null,
                sourceUrl: record.sourceUrl || null,
                hasPdf: !!pdfFile && pdfSet.has(pdfFile),
                pdfFile,
                paramCount: record.parameters.length,
                orphan: false,
            });
        } catch (e) {
            console.warn('跳过无法解析的公告记录:', jsonName, e);
        }
    }

    // 孤儿 PDF：没有同名 JSON 认领的
    for (const pdfName of pdfSet) {
        if (claimedPdfs.has(pdfName)) continue;
        const parsed = parseAnnouncementBaseName(pdfName.slice(0, -'.pdf'.length));
        infos.push({
            jsonFile: '',
            announceNo: parsed.announceNo,
            batch: parsed.batch || null,
            vehicleName: parsed.vehicleName || null,
            importedAt: null,
            sourceUrl: null,
            hasPdf: true,
            pdfFile: pdfName,
            paramCount: 0,
            orphan: true,
        });
    }
    return infos;
};

/** 移入 macOS 废纸篓（仅 Tauri 环境可用；fs 插件无 trash API，走自定义 Rust 命令） */
export const moveToTrash = async (paths: string[]): Promise<void> => {
    if (paths.length === 0) return;
    if (!isTauri()) {
        throw new Error('移入废纸篓仅桌面端可用');
    }
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('move_to_trash', { paths });
};

/** 把文件引用写入系统剪贴板（粘贴到 Finder/微信/邮件即为目标文件；走 Rust 原生粘贴板） */
export const copyFilesToClipboard = async (paths: string[]): Promise<void> => {
    if (paths.length === 0) return;
    if (!isTauri()) {
        throw new Error('复制文件到剪贴板仅桌面端可用');
    }
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('copy_files_to_clipboard', { paths });
};
