import { message } from 'antd';
import { PLATFORM_COPY } from '../../constants/copy';
import { useRegulationStore } from '../../store/regulationStore';
import { copyFilesToClipboard } from '../../utils/announcementRecord';
import { formatErrorMessage } from '../../utils/errorMessage';
import { archiveRegulationFiles, extractHints } from '../../utils/regulationIO';
import {
    applyHints,
    formatSiteUrl,
    pickSite,
    type RegulationRecord,
    type SiteTemplate,
    type UnregisteredFile,
} from '../../utils/regulationTypes';
import type { ArchiveConfirmEntry } from './RegulationImportModal';

/** 后台为刚登记的 PDF 抽取首页发布/实施日期与代替关系（4 并发分块，失败静默跳过） */
export async function enrichRegulationHints(rootPath: string, fileNames: string[]): Promise<void> {
    if (!rootPath || fileNames.length === 0) return;
    let changed = false;
    const { join } = await import('@tauri-apps/api/path');
    const CHUNK = 4;
    for (let i = 0; i < fileNames.length; i += CHUNK) {
        const slice = fileNames.slice(i, i + CHUNK);
        await Promise.all(
            slice.map(async fileName => {
                const state = useRegulationStore.getState();
                const rec = state.sidecar.records.find(r => r.fileName === fileName);
                if (!rec) return;
                try {
                    const full = await join(rootPath, fileName);
                    const hints = await extractHints(full);
                    if (!hints) return;
                    const next = applyHints(rec, hints);
                    if (
                        next.publishedAt !== rec.publishedAt ||
                        next.effectiveAt !== rec.effectiveAt ||
                        next.status !== rec.status ||
                        next.textLayer !== rec.textLayer ||
                        next.replaces.join() !== rec.replaces.join()
                    ) {
                        state.upsertRecord(next);
                        changed = true;
                    }
                } catch {
                    // 单份失败不影响其余
                }
            }),
        );
    }
    if (changed) {
        try {
            await useRegulationStore.getState().persistSidecar();
            await useRegulationStore.getState().rescan();
        } catch {
            // 后台预填写回失败不打扰用户
        }
    }
}

export async function openRegulationFile(rootPath: string, rec: RegulationRecord): Promise<void> {
    if (!rec.fileName || !rootPath) return;
    try {
        const { join } = await import('@tauri-apps/api/path');
        const full = await join(rootPath, rec.fileName);
        const { openPath } = await import('@tauri-apps/plugin-opener');
        await openPath(full);
    } catch (e) {
        message.error(formatErrorMessage('打开原件失败', e));
    }
}

export async function copyRegulationFile(rootPath: string, rec: RegulationRecord): Promise<void> {
    if (!rec.fileName || !rootPath) return;
    try {
        const { join } = await import('@tauri-apps/api/path');
        const full = await join(rootPath, rec.fileName);
        await copyFilesToClipboard([full]);
        message.success('已复制 PDF 文件，可直接粘贴到微信或邮件');
    } catch (e) {
        message.error(formatErrorMessage('复制文件失败', e));
    }
}

export async function revealRegulationFile(rootPath: string, rec: RegulationRecord): Promise<void> {
    if (!rec.fileName || !rootPath) return;
    try {
        const { join } = await import('@tauri-apps/api/path');
        const full = await join(rootPath, rec.fileName);
        const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
        await revealItemInDir(full);
    } catch (e) {
        message.error(formatErrorMessage('定位文件失败', e));
    }
}

export async function revealRegulationRootDir(rootPath: string): Promise<void> {
    if (!rootPath) return;
    try {
        const { revealItemInDir } = await import('@tauri-apps/plugin-opener');
        await revealItemInDir(rootPath);
    } catch (e) {
        message.error(formatErrorMessage('无法打开法规目录（目录可能尚未创建）', e));
    }
}

export async function openRegulationAuthority(
    sites: SiteTemplate[],
    rec: RegulationRecord,
): Promise<void> {
    const site = pickSite(sites, rec.level);
    if (!site) {
        message.info('该层级暂无已配置的权威查询站点');
        return;
    }
    try {
        const url = formatSiteUrl(site.urlTemplate, rec.standardNo);
        const { openUrl } = await import('@tauri-apps/plugin-opener');
        await openUrl(url);
    } catch (e) {
        message.error(formatErrorMessage('打开权威查询失败', e));
    }
}

/** 打开原生多选 PDF 对话框，返回所选绝对路径列表（取消返回空数组） */
export async function pickRegulationPdfFiles(): Promise<string[]> {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const picked = await open({
        multiple: true,
        directory: false,
        title: '选择要归档导入的法规标准 PDF',
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
    });
    if (!picked) return [];
    return Array.isArray(picked) ? picked : [picked];
}

/** 复制外部 PDF 到 `{资产库}/法规标准/` 并同步写入登记记录 + 后台抽取首页线索 */
export async function archiveAndRegisterRegulations(
    rootPath: string,
    entries: ArchiveConfirmEntry[],
    trashOriginals: boolean,
): Promise<void> {
    const results = await archiveRegulationFiles(
        rootPath,
        entries.map(e => e.candidate.sourcePath),
        trashOriginals,
    );
    const succeeded: Array<{ file: UnregisteredFile; overrides: Partial<RegulationRecord> }> = [];
    const failed: string[] = [];

    results.forEach((res, idx) => {
        const entry = entries[idx];
        if (res.error) {
            failed.push(`${entry.candidate.baseName}（${res.error}）`);
            return;
        }
        succeeded.push({
            file: {
                fileName: res.fileName,
                fileSize: res.fileSize,
                notDownloaded: res.notDownloaded,
                parsed: entry.candidate.parsed,
            },
            overrides: entry.overrides,
        });
    });

    if (succeeded.length > 0) {
        const store = useRegulationStore.getState();
        store.registerFiles(succeeded);
        await store.persistSidecar();
        await store.rescan();
        void enrichRegulationHints(rootPath, succeeded.map(s => s.file.fileName));
    }

    if (failed.length > 0) {
        message.warning(`已归档 ${succeeded.length} 条，${failed.length} 条失败：${failed[0]}`);
    } else {
        const trashedCount = results.filter(r => r.trashed).length;
        message.success(
            trashedCount > 0
                ? `已归档并登记 ${succeeded.length} 条（${trashedCount} 个原文件已${PLATFORM_COPY.moveToTrash}）`
                : `已归档并登记 ${succeeded.length} 条法规记录`,
        );
    }
}
