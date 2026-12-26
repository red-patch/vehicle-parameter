import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Upload, Modal, Checkbox, Button, message, Tooltip, Input, Tag, Select, Table, Segmented } from 'antd';
import { warnLibraryPathMissing } from '../../utils/libraryPathPrompt';
import { DownOutlined, PlusOutlined, UpOutlined } from '@ant-design/icons';
import { useVehicleStore } from '../../store/vehicleStore';
import { useShallow } from 'zustand/react/shallow';
import { openWorkbookAsync, parseHandleAsync, releaseWorkbookHandle } from '../../utils/excelParserAsync';
import type { SheetData, SheetPreview, SheetParseConfig } from '../../types';
import ExcelPreviewDialog from './ExcelPreviewDialog';
import ImportDiffModal from '../AssetLibrary/ImportDiffModal';
import SheetPickerModal from './SheetPickerModal';
import { formatErrorMessage } from '../../utils/errorMessage';
import {
    loadAssetTags,
    saveAssetTags,
    getAssetFilesWithInfo,
    loadAssetMeta,
    loadAssetFile,
    type AssetFileInfo,
} from '../../utils/assetManager';
import { loadFacetValues, loadFacetVocab } from '../../utils/assetFacets';
import { deriveVehicleGroupKey, resolveVehicleGroupKey } from '../../utils/assetGovernance';
import {
    classifyImportCandidatesV2,
    isDeprecatedAssetFileName,
    type MatchKind,
} from '../../utils/assetIdentity';
import {
    analyzeBatchChangeImpact,
    applyConflictStrategyToPlan,
    applyFieldMergePlan,
    buildFieldMergePlan,
    type BatchChangeImpact,
    type FieldMergePlan,
} from '../../utils/assetMerge';
import { commitAssetsBatch, revertImportBatch, type CommitAssetItem } from '../../utils/assetCommit';
import FieldMergeModal from '../AssetLibrary/FieldMergeModal';
import { ensureTagsInDefaultGroup, getAssetTagGroupsSync } from '../../utils/assetTagGroups';
import { clearImportTransients } from '../../utils/importTransients';
import TagSelector from '../common/TagSelector';
import { MODAL_TABLE_SCROLL_Y, NUMERIC_COLUMN, pagePagination } from '../common/tablePresets';
import SearchInput from '../common/SearchInput';
import CountLabel from '../common/CountLabel';
import StatusDot, { type StatusTone } from '../common/StatusDot';

type PreviewVerdict = 'unchanged' | 'safe_increment' | 'conflict' | 'new' | 'suspect';
type PreviewDecision = 'save' | 'merge' | 'skip';

/** 判定 → 徽章/选项元数据（资产治理 2.0 五分类） */
const VERDICT_META: Record<PreviewVerdict, { label: string; tone: StatusTone }> = {
  unchanged: { label: '无变化', tone: 'neutral' },
  safe_increment: { label: '安全增量', tone: 'success' },
  conflict: { label: '有变更冲突', tone: 'warning' },
  new: { label: '全新车型', tone: 'info' },
  suspect: { label: '疑似归属', tone: 'danger' },
};

const DECISION_OPTIONS: Record<PreviewVerdict, { value: PreviewDecision; label: string }[]> = {
  unchanged: [{ value: 'skip', label: '自动跳过' }, { value: 'save', label: '仍按新车保存' }],
  safe_increment: [{ value: 'merge', label: '增量合并活体' }, { value: 'skip', label: '跳过' }, { value: 'save', label: '拆为独立款' }],
  conflict: [{ value: 'merge', label: '按方案合并' }, { value: 'skip', label: '跳过' }, { value: 'save', label: '拆为独立款' }],
  new: [{ value: 'save', label: '新增活体入库' }, { value: 'skip', label: '跳过' }],
  suspect: [{ value: 'skip', label: '跳过' }, { value: 'merge', label: '归并到所选活体' }, { value: 'save', label: '按新款独立入库' }],
};

interface PendingImportProduct {
  name: string;
  count: number;
  checked?: boolean;
  customName?: string;
  tags?: string[];
  verdict: PreviewVerdict;
  matchKind?: MatchKind | 'batch_duplicate';
  reason?: string;
  matchedFiles: string[];
  /** merge 决策作用的目标活体文件（支持多等级归属勾选多个） */
  targetFiles: string[];
  decision: PreviewDecision;
  mergePlan?: FieldMergePlan | null;
  promotedSlots?: { admissionLevel?: string; modelYear?: string };
  productNameChanged?: boolean;
  variant?: string | null;
  batchChangeHint?: string;
}

interface FileManagerProps {
    hiddenAssetButton?: boolean;
    onSelectFile?: (fileName: string | null) => void;
    focusedFile?: string | null;
}
const FileManager: React.FC<FileManagerProps> = () => {

  const [uploading, setUploading] = useState(false);
  const { assetLibraryPath, bumpAssetVersion, bumpAssetTagGroupsVersion } = useVehicleStore(useShallow(state => ({
    assetLibraryPath: state.assetLibraryPath,
    bumpAssetVersion: state.bumpAssetVersion,
    bumpAssetTagGroupsVersion: state.bumpAssetTagGroupsVersion,
  })));

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      await openPreviewDialog(file);
    } catch {
      message.error('无法预览文件');
    } finally {
      setUploading(false);
    }
    return false;
  };

  const openPreviewDialog = async (file: File) => {
    const info = await openWorkbookAsync(file);
    // 全横向格式（参数为列、车型为行，如"产品准入导出"）：列角色配置无法表达，
    // 直接自动解析进入车型确认弹窗
    if (info.orientation === 'horizontal') {
      pendingHandleIdRef.current = null; // 横向路径同步消费，不残留到确认阶段
      await importHorizontalDirectly(info.fileName, info.handleId);
      return;
    }
    pendingHandleIdRef.current = info.handleId; // 供 handlePreviewConfirm 复用
    setPendingFileName(info.fileName);
    setPreviewData(info.previews);
    if (info.previews.length > 1) {
      setSheetPickerData(info.previews.map(p => ({ name: p.sheetName, totalRows: p.totalRows })));
      setSheetPickerOpen(true);
    } else {
      setPreviewOpen(true);
    }
  };

  const importHorizontalDirectly = async (fileName: string, handleId: number) => {
    try {
      // 用 handle 在解析侧解析：不重读文件、workbook 也不过线程边界
      const data = await parseHandleAsync(handleId);
      const productCount = new Set(data.data.map(p => p.productName)).size;
      message.info(`检测到横向格式（参数为列、车型为行），已解析出 ${productCount} 个车型`);
      await showProductConfirm(data, fileName);
    } catch (err) {
      message.error('解析失败：' + (err instanceof Error ? err.message : String(err)));
    } finally {
      // 横向路径同步消费完，立即释放（不残留到确认阶段）
      releaseWorkbookHandle(handleId);
    }
  };

  /** 按产品分组并弹出「确认导入车型」弹窗（预览配置路径与横向快捷路径共用） */
  const showProductConfirm = async (data: SheetData, fileName: string) => {
    const productGroups = new Map<string, typeof data.data>();
    data.data.forEach(p => {
      const key = p.productName || data.fileName;
      if (!productGroups.has(key)) productGroups.set(key, []);
      productGroups.get(key)!.push(p);
    });
    let products: PendingImportProduct[] = Array.from(productGroups.entries()).map(([name, params]) => ({
      name,
      count: params.length,
      checked: true,
      verdict: 'new',
      matchedFiles: [],
      targetFiles: [],
      decision: 'save',
    }));

    // 资产治理 2.0：两段式身份查重 + 活体索引 + Rust/TS 内容指纹直判无变化
    if (assetLibraryPath) {
      try {
        const [infos, meta, vocab, facetValues] = await Promise.all([
          getAssetFilesWithInfo(assetLibraryPath),
          loadAssetMeta(assetLibraryPath),
          loadFacetVocab(assetLibraryPath),
          loadFacetValues(assetLibraryPath),
        ]);
        const liveInfos = infos.filter(i => {
          const st = meta[i.fileName]?.status;
          return st !== 'deprecated' && st !== 'superseded' && !isDeprecatedAssetFileName(i.fileName);
        });
        setLiveAssetsSnapshot(liveInfos);
        const candidates = Array.from(productGroups.entries()).map(([name, params]) => ({
          fileName: name,
          productName: name,
          params,
          groupKey: deriveVehicleGroupKey(name, name),
        }));
        const results = classifyImportCandidatesV2(
          candidates,
          infos,
          meta,
          info => resolveVehicleGroupKey(info, meta[info.fileName]),
          vocab,
          facetValues,
        );
        products = products.map((p, i) => {
          const r = results[i];
          const verdict: PreviewVerdict = r.verdict === 'unchanged'
            ? 'unchanged'
            : r.verdict === 'updated'
              ? 'safe_increment' // 二次字段精化后再细分 safe_increment / conflict / unchanged
              : r.verdict === 'suspect'
                ? 'suspect'
                : 'new';
          const decision: PreviewDecision = verdict === 'unchanged' || verdict === 'suspect'
            ? 'skip'
            : verdict === 'new'
              ? 'save'
              : 'merge';
          const baseTargetName = (r.matchedFiles[0] || '').replace(/\.json$/i, '').trim();
          const needBatchSuffix = Boolean(
            r.matchKind === 'cross_batch_new'
            && r.suggestedVariant
            && !p.name.includes(r.suggestedVariant)
            && p.name.trim() === baseTargetName,
          );
          return {
            ...p,
            checked: verdict !== 'unchanged',
            verdict,
            matchKind: r.matchKind,
            reason: r.reason,
            matchedFiles: r.matchedFiles,
            targetFiles: r.matchedFiles.length > 0 ? [r.matchedFiles[0]] : [],
            decision,
            promotedSlots: r.promotedSlots,
            productNameChanged: r.productNameChanged,
            variant: r.suggestedVariant ?? undefined,
            customName: needBatchSuffix ? `${p.name} (${r.suggestedVariant})` : p.customName,
          };
        });
      } catch (e) {
        console.warn('导入查重失败，全部按新增处理', e);
      }
    }

    setPendingProducts(products);
    setPendingProductData(data.data);
    setPendingPendingFileName(fileName);
    setVerdictFilter('all');
    setConfirmSearch('');
    contentRefineDoneRef.current = false;
    setConfirmModalVisible(true);
    setPreviewOpen(false);
  };

  const handlePreviewConfirm = async (configs: SheetParseConfig[]) => {
    try {
      const handleId = pendingHandleIdRef.current;
      // handleId 为 null 只有在弹窗未经 openPreviewDialog 打开时才可能发生——异常态。
      // 预览弹窗打开时必已写入 handle，用户看不到此分支（上传入口被遮罩挡住）。
      if (handleId === null) { message.error('预览会话已失效，请重新选择文件'); return; }
      // 在解析侧用缓存的 workbook 解析：不重读文件、workbook 不过线程边界
      const data = await parseHandleAsync(handleId, configs);
      await showProductConfirm(data, pendingFileName);
    } catch (err) {
      // 解析侧会抛用户可读错误（如「按当前配置未提取到任何参数数据」）；
      // 必须在此捕获，否则 onConfirm 未被 await 会让它变成无人处理的 rejection。
      message.error('解析失败：' + (err instanceof Error ? err.message : String(err)));
      return;
    }
    setPreviewOpen(false);
    releaseImportTransients();
  };

  const handleConfirmSave = async () => {
    if (!assetLibraryPath) { warnLibraryPathMissing('error'); return; }
    const selected = pendingProducts.filter(p => p.checked !== false && p.decision !== 'skip');
    if (selected.length === 0) { message.warning('请至少选择一个要处理的车型（处理方式为「跳过」的不会写入）'); return; }

    const skippedCount = pendingProducts.length - selected.length;
    setImportSaving({ active: true, done: 0, total: selected.length });
    try {
      const paramsByProduct = new Map<string, import('../../types').VehicleParameter[]>();
      for (const p of pendingProductData) {
        const key = p.productName || pendingPendingFileName;
        const list = paramsByProduct.get(key);
        if (list) list.push(p);
        else paramsByProduct.set(key, [p]);
      }

      const nowIso = new Date().toISOString();
      const commitItems: CommitAssetItem[] = [];
      const itemMeta: Array<{ prod: PendingImportProduct; isNew: boolean }> = [];
      let effectiveSkipped = skippedCount;

      for (const prod of selected) {
        const incomingParams = paramsByProduct.get(prod.name) ?? [];
        if (prod.decision === 'merge') {
          const targets = prod.targetFiles.length > 0 ? prod.targetFiles : prod.matchedFiles.slice(0, 1);
          if (targets.length === 0) {
            effectiveSkipped += 1;
            continue;
          }
          for (const targetFile of targets) {
            const liveSheet = await loadAssetFile(assetLibraryPath, targetFile);
            if (!liveSheet) {
              effectiveSkipped += 1;
              continue;
            }
            const liveProdName = liveSheet.productName || targetFile.replace(/\.json$/i, '');
            const plan = (targetFile === prod.matchedFiles[0] && prod.mergePlan)
              ? prod.mergePlan
              : buildFieldMergePlan(liveSheet.data, incomingParams);
            const { mergedParams, diffSummary, hasEffectiveChange } = applyFieldMergePlan(
              liveSheet.data,
              plan,
              liveProdName,
              nowIso,
            );
            if (!hasEffectiveChange) {
              effectiveSkipped += 1;
              continue;
            }
            const noteParts: string[] = [];
            if (prod.promotedSlots?.admissionLevel) noteParts.push(`初准转正 → ${prod.promotedSlots.admissionLevel}级`);
            if (prod.promotedSlots?.modelYear) noteParts.push(`补齐年款 → ${prod.promotedSlots.modelYear}款`);
            commitItems.push({
              action: 'update',
              liveFileName: targetFile,
              productName: liveProdName,
              parameters: mergedParams,
              variant: liveSheet.variant,
              source: 'batch-import',
              sourceFile: pendingPendingFileName,
              note: noteParts.length > 0 ? noteParts.join('，') : undefined,
              diffSummary,
            });
            itemMeta.push({ prod, isNew: false });
          }
        } else {
          // save：按全新车型/独立款新增活体
          const finalName = (prod.customName || prod.name).trim();
          commitItems.push({
            action: 'create',
            baseName: finalName,
            productName: finalName,
            parameters: incomingParams.map(p => ({ ...p, productName: finalName, editedBy: 'import' })),
            variant: prod.variant ?? undefined,
            source: 'batch-import',
            sourceFile: pendingPendingFileName,
          });
          itemMeta.push({ prod, isNew: true });
        }
      }

      if (commitItems.length === 0) {
        message.info('所选车型经字段级比对均无实质变更，无需写盘');
        setConfirmModalVisible(false);
        releaseImportTransients();
        return;
      }

      const { batchId, results } = await commitAssetsBatch(assetLibraryPath, commitItems, {
        recordBatch: {
          sourceFileName: pendingPendingFileName,
          skippedCount: effectiveSkipped,
        },
        nowIso,
      });
      setImportSaving({ active: true, done: results.filter(r => r.ok).length, total: commitItems.length });

      const failures = results.filter(r => !r.ok);
      if (failures.length > 0) {
        message.warning(`${failures.length} 个文件提交失败（如 ${failures[0].fileName}：${failures[0].error ?? '未知错误'}）`);
      }

      const tagEntries: Array<{ fileName: string; tags: string[]; mergeExisting: boolean }> = [];
      const allNewTags = new Set<string>();
      let createdCount = 0;
      let mergedCount = 0;

      results.forEach((r, i) => {
        if (!r.ok) return;
        const { prod, isNew } = itemMeta[i];
        if (isNew) createdCount += 1;
        else mergedCount += 1;
        if (prod.tags && prod.tags.length > 0) {
          tagEntries.push({ fileName: r.fileName, tags: prod.tags, mergeExisting: !isNew });
          prod.tags.forEach(t => allNewTags.add(t));
        }
      });

      // 标签一次性写盘：新增直接写，合并活体仅追加不覆盖既有标签（如关键车型）
      if (tagEntries.length > 0) {
        const tags = await loadAssetTags(assetLibraryPath);
        tagEntries.forEach(({ fileName, tags: list, mergeExisting }) => {
          tags[fileName] = mergeExisting
            ? Array.from(new Set([...(tags[fileName] || []), ...list]))
            : list;
        });
        await saveAssetTags(assetLibraryPath, tags);
      }
      if (allNewTags.size > 0) {
        const groupsUpdated = await ensureTagsInDefaultGroup(assetLibraryPath, Array.from(allNewTags));
        if (groupsUpdated) bumpAssetTagGroupsVersion();
      }

      bumpAssetVersion();
      setConfirmModalVisible(false);
      setPendingFileName('');
      releaseImportTransients();

      const parts: string[] = [];
      if (createdCount > 0) parts.push(`新增 ${createdCount} 台活体`);
      if (mergedCount > 0) parts.push(`增量合并 ${mergedCount} 台（旧版已存版本历史）`);
      if (effectiveSkipped > 0) parts.push(`跳过 ${effectiveSkipped} 台`);

      if (batchId) {
        const key = `import-ok-${batchId}`;
        message.success({
          key,
          duration: 8,
          content: (
            <span className="inline-flex items-center gap-2">
              <span>已导入至资产库：{parts.join('，')}</span>
              <Button
                size="small"
                type="link"
                className="!p-0 !h-auto"
                onClick={async () => {
                  message.destroy(key);
                  const hide = message.loading('正在撤销本次导入批次…', 0);
                  try {
                    const rv = await revertImportBatch(assetLibraryPath, batchId);
                    bumpAssetVersion();
                    message.success(`已撤销本次导入：归档新增 ${rv.archivedCreated} 台，回滚更新 ${rv.restoredUpdated} 台`);
                  } catch (e) {
                    message.error(formatErrorMessage('撤销批次失败', e));
                  } finally {
                    hide();
                  }
                }}
              >
                撤销本次导入
              </Button>
            </span>
          ),
        });
      } else {
        message.success(`已导入至资产库：${parts.join('，')}`);
      }
    } finally {
      setImportSaving({ active: false, done: 0, total: 0 });
    }
  };

  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewData, setPreviewData] = useState<SheetPreview[]>([]);
  const [pendingFileName, setPendingFileName] = useState('');
  const [sheetPickerOpen, setSheetPickerOpen] = useState(false);
  const [sheetPickerData, setSheetPickerData] = useState<{ name: string; totalRows: number }[]>([]);
  const [preselectedDisabledSheets, setPreselectedDisabledSheets] = useState<Set<string>>(new Set());
  const [confirmModalVisible, setConfirmModalVisible] = useState(false);
  const [pendingProducts, setPendingProducts] = useState<PendingImportProduct[]>([]);
  const [liveAssetsSnapshot, setLiveAssetsSnapshot] = useState<AssetFileInfo[]>([]);
  const [mergeModalState, setMergeModalState] = useState<{ open: boolean; idx: number }>({ open: false, idx: -1 });
  const [diffState, setDiffState] = useState<{
    open: boolean; baseFileName: string; targetName: string;
    base: SheetData | null; target: SheetData | null;
  }>({ open: false, baseFileName: '', targetName: '', base: null, target: null });
  /** 预览阶段解析出的 workbook 留在解析侧；主线程只持 handle（内存治理 P2）。
   *  非横向路径：openPreviewDialog 写入，releaseImportTransients 释放。
   *  横向路径不经此 ref（写入前即置 null），由 importHorizontalDirectly 的 finally 单独释放。 */
  const pendingHandleIdRef = useRef<number | null>(null);
  /** 释放导入过程态（previewData/diffState/解析侧 workbook handle）。
   *  预览/确认/选择器的关闭与取消路径统一走它。 */
  const releaseImportTransients = useCallback(() => {
    if (pendingHandleIdRef.current !== null) {
      releaseWorkbookHandle(pendingHandleIdRef.current);
      pendingHandleIdRef.current = null;
    }
    clearImportTransients({ setPreviewData, setDiffState });
  }, []);
  // 大批量导入预览：五分类筛选 + 搜索
  const [verdictFilter, setVerdictFilter] = useState<'all' | PreviewVerdict>('all');
  const [confirmSearch, setConfirmSearch] = useState('');
  const contentRefineDoneRef = useRef(false);
  // 批量落盘进度
  const [importSaving, setImportSaving] = useState<{ active: boolean; done: number; total: number }>({ active: false, done: 0, total: 0 });

  /** 打开字段级合并裁定弹窗（若尚未加载该行 mergePlan 则即时读盘计算） */
  const openMergeReview = async (idx: number) => {
    const prod = pendingProducts[idx];
    const targetFile = prod?.targetFiles[0] || prod?.matchedFiles[0];
    if (!assetLibraryPath || !prod || !targetFile) return;
    if (!prod.mergePlan) {
      try {
        const liveSheet = await loadAssetFile(assetLibraryPath, targetFile);
        if (!liveSheet) { message.warning('无法读取目标活体资产'); return; }
        const incoming = pendingProductData.filter(p => (p.productName || pendingPendingFileName) === prod.name);
        const plan = buildFieldMergePlan(liveSheet.data, incoming);
        setPendingProducts(prev => prev.map((row, i) => (i === idx ? { ...row, mergePlan: plan } : row)));
      } catch (e) {
        message.error(formatErrorMessage('计算字段差异失败', e));
        return;
      }
    }
    setMergeModalState({ open: true, idx });
  };
  const [pendingProductData, setPendingProductData] = useState<import('../../types').VehicleParameter[]>([]);
  const [pendingPendingFileName, setPendingPendingFileName] = useState('');
  const [allImportTags, setAllImportTags] = useState<string[]>([]);

  // 打开确认弹窗时加载可用标签
  useEffect(() => {
    if (confirmModalVisible && assetLibraryPath) {
      loadAssetTags(assetLibraryPath).then(tagsMap => {
        const tagSet = new Set<string>();
        Object.values(tagsMap).forEach(tags => tags.forEach(t => tagSet.add(t)));
        getAssetTagGroupsSync().groups.forEach(g => g.tags.forEach(t => tagSet.add(t)));
        setAllImportTags(Array.from(tagSet).sort());
      }).catch(() => {});
    }
  }, [confirmModalVisible, assetLibraryPath]);

  // 五分类统计（统计条点击即筛选）
  const verdictCounts = useMemo(() => ({
    all: pendingProducts.length,
    safe_increment: pendingProducts.filter(p => p.verdict === 'safe_increment').length,
    conflict: pendingProducts.filter(p => p.verdict === 'conflict').length,
    new: pendingProducts.filter(p => p.verdict === 'new').length,
    suspect: pendingProducts.filter(p => p.verdict === 'suspect').length,
    unchanged: pendingProducts.filter(p => p.verdict === 'unchanged').length,
  }), [pendingProducts]);

  // 表格行：附原始下标（状态更新用），按分类 tab + 搜索过滤
  const confirmTableRows = useMemo(() => pendingProducts
    .map((p, idx) => ({ ...p, __idx: idx }))
    .filter(p => verdictFilter === 'all' || p.verdict === verdictFilter)
    .filter(p => {
      const kw = confirmSearch.trim().toLowerCase();
      if (!kw) return true;
      return p.name.toLowerCase().includes(kw) || (p.customName || '').toLowerCase().includes(kw);
    }), [pendingProducts, verdictFilter, confirmSearch]);

  // 字段级二次精化：仅对命中活体且内容指纹不同的行加载活体 JSON 计算 FieldMergePlan，
  // 细分为：无变化（自动跳过）/ 安全增量（自动合并）/ 冲突更新（区分系统变更与人工精校）。
  useEffect(() => {
    if (!confirmModalVisible || contentRefineDoneRef.current || !assetLibraryPath) return;
    const targets = pendingProducts
      .map((p, idx) => ({ p, idx }))
      .filter(({ p }) => p.verdict === 'safe_increment' && p.matchedFiles.length > 0);
    contentRefineDoneRef.current = true;
    if (targets.length === 0) return;
    let cancelled = false;
    (async () => {
      const paramsByProduct = new Map<string, import('../../types').VehicleParameter[]>();
      for (const x of pendingProductData) {
        const key = x.productName || pendingPendingFileName;
        const list = paramsByProduct.get(key);
        if (list) list.push(x);
        else paramsByProduct.set(key, [x]);
      }
      const updates = new Map<number, { plan: FieldMergePlan; impact: BatchChangeImpact }>();
      const CHUNK = 8;
      for (let i = 0; i < targets.length; i += CHUNK) {
        if (cancelled) return;
        const slice = targets.slice(i, i + CHUNK);
        const batchResults = await Promise.all(slice.map(async ({ p, idx }) => {
          try {
            const base = await loadAssetFile(assetLibraryPath, p.matchedFiles[0]);
            if (!base) return null;
            const incoming = paramsByProduct.get(p.name) ?? [];
            const plan = buildFieldMergePlan(base.data, incoming);
            const impact = analyzeBatchChangeImpact(base.data, incoming, plan);
            return { idx, plan, impact };
          } catch {
            return null;
          }
        }));
        batchResults.forEach(item => { if (item) updates.set(item.idx, { plan: item.plan, impact: item.impact }); });
      }
      if (cancelled || updates.size === 0) return;
      let autoSkipped = 0;
      setPendingProducts(prev => prev.map((p, idx) => {
        const hit = updates.get(idx);
        if (!hit) return p;
        const { plan, impact } = hit;
        if (plan.category === 'unchanged') {
          autoSkipped += 1;
          return {
            ...p,
            checked: false,
            verdict: 'unchanged',
            decision: 'skip',
            mergePlan: plan,
            reason: '字段内容无实质差异（仅空模板列或空白差异），已自动跳过',
          };
        }
        // 跨公告批次：统一默认转为「新批次独立款」保留活体（与存量治理 100% 一致，可手动改为合并原活体）
        if (impact.recommendNewAsset) {
          const baseTargetName = (p.matchedFiles[0] || '').replace(/\.json$/i, '').trim();
          const needBatchSuffix = Boolean(
            impact.suggestedVariant
            && !p.name.includes(impact.suggestedVariant)
            && p.name.trim() === baseTargetName,
          );
          const coreSample = impact.coreHardwareConflicts.slice(0, 2).join('、');
          const batchRange = `${impact.liveBatch}批 → ${impact.incomingBatch}批`;
          const detailNote = coreSample
            ? `含 ${coreSample} 等 ${impact.totalConflicts} 项冲突`
            : impact.totalConflicts > 0
              ? `共 ${impact.totalConflicts} 项变更差异`
              : '核心件一致';
          return {
            ...p,
            verdict: 'new',
            decision: 'save',
            checked: true,
            variant: impact.suggestedVariant,
            customName: needBatchSuffix ? `${p.name} (${impact.suggestedVariant})` : p.customName,
            batchChangeHint: batchRange,
            mergePlan: plan,
            reason: `跨公告批次（${batchRange}，${detailNote}），默认新批次独立入库`,
          };
        }
        // 同批次（或无批次）但命中核心硬件冲突：禁止默认自动合并，拦截待人工裁定
        if (!impact.batchChanged && impact.coreHardwareConflicts.length > 0) {
          const coreSample = impact.coreHardwareConflicts.slice(0, 3).join('、');
          return {
            ...p,
            verdict: 'conflict',
            decision: 'skip',
            checked: false,
            mergePlan: plan,
            reason: `同批次核心硬件冲突（${coreSample}${impact.coreHardwareConflicts.length > 3 ? '等' : ''}，共 ${impact.totalConflicts} 项），已拦截请人工裁定`,
          };
        }
        if (plan.category === 'conflict') {
          const { sourceConflict, manualConflict, fillEmpty, newField } = plan.summary;
          const desc = [
            sourceConflict > 0 ? `系统变更 ${sourceConflict}` : '',
            manualConflict > 0 ? `人工精校保护 ${manualConflict}` : '',
            fillEmpty + newField > 0 ? `安全补全 ${fillEmpty + newField}` : '',
          ].filter(Boolean).join(' · ');
          return {
            ...p,
            verdict: 'conflict',
            decision: 'merge',
            mergePlan: plan,
            reason: `${p.reason ? `${p.reason}；` : ''}${desc}`,
          };
        }
        const inc = plan.summary.fillEmpty + plan.summary.newField;
        return {
          ...p,
          verdict: 'safe_increment',
          decision: 'merge',
          mergePlan: plan,
          reason: `${p.reason ? `${p.reason}；` : ''}纯安全增量（+${inc} 项）`,
        };
      }));
      if (autoSkipped > 0) {
        message.info(`${autoSkipped} 台命中活体经字段比对无实质变化，已自动改为跳过`);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmModalVisible]);

  const handleSheetPickerConfirm = (disabledSheets: Set<string>) => {
    setSheetPickerOpen(false);
    setPreselectedDisabledSheets(disabledSheets);
    setPreviewOpen(true);
  };
  const handleSheetPickerSkip = () => {
    setSheetPickerOpen(false);
    setPreselectedDisabledSheets(new Set());
    setPreviewOpen(true);
  };
  const handleSheetPickerCancel = () => {
    setSheetPickerOpen(false);
    setPreselectedDisabledSheets(new Set());
    releaseImportTransients();
  };
  /** 关闭「确认导入车型」弹窗并释放导入过程态（非横向与横向导入路径共用） */
  const handleConfirmModalCancel = () => {
    setConfirmModalVisible(false);
    setPendingProductData([]);
    releaseImportTransients();
  };
  return (
    <>
      <Upload beforeUpload={handleUpload} showUploadList={false} accept=".xlsx,.xls">
        <Button type="primary" icon={<PlusOutlined />} loading={uploading} block size="small">导入车型数据</Button>
      </Upload>

      <ExcelPreviewDialog open={previewOpen} previews={previewData} fileName={pendingFileName}
        onConfirm={handlePreviewConfirm}
        onCancel={() => { setPreviewOpen(false); releaseImportTransients(); }}
        preselectedDisabledSheets={preselectedDisabledSheets} />
      <SheetPickerModal open={sheetPickerOpen} sheets={sheetPickerData}
        onConfirm={handleSheetPickerConfirm} onSkip={handleSheetPickerSkip} onCancel={handleSheetPickerCancel} />
      
      {/* 多车型导入确认弹窗（资产治理 2.0：五分类 + 字段级增量合并） */}
      {confirmModalVisible && (
        <Modal
          open={confirmModalVisible}
          title="确认导入车型（增量合并）"
          width={1060}
          closable={!importSaving.active}
          maskClosable={!importSaving.active}
          keyboard={!importSaving.active}
          onCancel={() => { if (!importSaving.active) handleConfirmModalCancel(); }}
          footer={[
            <Button key="cancel" disabled={importSaving.active}
              onClick={handleConfirmModalCancel}>取消</Button>,
            <Button key="confirm" type="primary" loading={importSaving.active} onClick={handleConfirmSave}>
              {importSaving.active
                ? `提交中…（${importSaving.total} 个）`
                : `提交至资产库 (${pendingProducts.filter(p => p.checked !== false && p.decision !== 'skip').length})`}
            </Button>,
          ]}
        >
          <div className="mb-3 text-body text-2 flex items-center justify-between flex-wrap gap-2">
            <span>
              解析发现 <b>{pendingProducts.length}</b> 台车型，已按两段式身份与活体资产完成比对（无变化自动跳过，合并前旧活体自动存入版本历史）：
            </span>
            {verdictCounts.conflict > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <Button
                  size="small"
                  onClick={() => {
                    setPendingProducts(prev => prev.map(p => (
                      p.verdict === 'conflict' && p.mergePlan
                        ? { ...p, mergePlan: applyConflictStrategyToPlan(p.mergePlan, 'use_new', false) }
                        : p
                    )));
                    message.success('已批量设为：采纳系统变更，继续保护人工精校字段');
                  }}
                >
                  冲突批量采纳（保人工）
                </Button>
                <Button
                  size="small"
                  onClick={() => {
                    setPendingProducts(prev => prev.map(p => (
                      p.verdict === 'conflict' && p.mergePlan
                        ? { ...p, mergePlan: applyConflictStrategyToPlan(p.mergePlan, 'keep_old', true) }
                        : p
                    )));
                    message.info('已批量设为：全部冲突字段保留旧值');
                  }}
                >
                  冲突全部留旧
                </Button>
              </span>
            )}
          </div>

          {/* 筛选行：五分类 Segmented 在左、搜索在右 */}
          <div className="flex items-center gap-3 mb-2 flex-wrap">
            <Segmented
              value={verdictFilter}
              onChange={v => setVerdictFilter(v as 'all' | PreviewVerdict)}
              options={[
                { label: <CountLabel label="全部" count={verdictCounts.all} />, value: 'all' },
                { label: <CountLabel label="安全增量" count={verdictCounts.safe_increment} />, value: 'safe_increment' },
                { label: <CountLabel label="有冲突" count={verdictCounts.conflict} />, value: 'conflict' },
                { label: <CountLabel label="全新车型" count={verdictCounts.new} />, value: 'new' },
                { label: <CountLabel label="疑似归属" count={verdictCounts.suspect} />, value: 'suspect' },
                { label: <CountLabel label="无变化" count={verdictCounts.unchanged} />, value: 'unchanged' },
              ]}
            />
            <SearchInput
              className="ml-auto"
              placeholder="搜索车型名 / 文件名"
              value={confirmSearch}
              onChange={setConfirmSearch}
            />
          </div>

          {/* 批量操作栏 */}
          <BatchOperationsBar
            total={pendingProducts.length}
            checkedCount={pendingProducts.filter(p => p.checked !== false).length}
            onSelectAll={(checked) => setPendingProducts(prev => prev.map(p => ({ ...p, checked })))}
            onBatchTag={(tag) => {
              setPendingProducts(prev => prev.map(p => ({
                ...p,
                tags: p.checked !== false ? [...new Set([...(p.tags || []), ...tag])] : p.tags,
              })));
              setAllImportTags(prev => {
                const merged = new Set(prev);
                tag.forEach(t => merged.add(t));
                return Array.from(merged).sort();
              });
            }}
            onBatchRename={(prefix, suffix) => {
              setPendingProducts(prev => prev.map(p => ({
                ...p,
                customName: p.checked !== false ? `${prefix}${p.customName || p.name}${suffix}` : p.customName,
              })));
            }}
            allImportTags={allImportTags}
          />

          {/* 分页表格 */}
          <Table
            size="small"
            rowKey={r => String(r.__idx)}
            dataSource={confirmTableRows}
            pagination={pagePagination()}
            scroll={{ y: MODAL_TABLE_SCROLL_Y }}
            rowSelection={{
              selectedRowKeys: pendingProducts.flatMap((p, i) => (p.checked !== false ? [String(i)] : [])),
              onChange: (keys) => {
                const keySet = new Set((keys as string[]).map(String));
                const viewKeys = new Set(confirmTableRows.map(r => String(r.__idx)));
                setPendingProducts(prev => prev.map((p, i) => (
                  viewKeys.has(String(i)) ? { ...p, checked: keySet.has(String(i)) } : p
                )));
              },
              columnWidth: 36,
            }}
            columns={[
              {
                title: '导入车型',
                dataIndex: 'name',
                width: 180,
                ellipsis: { showTitle: false },
                render: (_, prod) => (
                  <Tooltip title={prod.name} placement="topLeft">
                    <span className="block truncate">{prod.name}</span>
                  </Tooltip>
                ),
              },
              {
                title: '参数',
                dataIndex: 'count',
                width: 52,
                ...NUMERIC_COLUMN,
              },
              {
                title: '判定',
                key: 'verdict',
                width: 102,
                render: (_, prod) => (
                  <StatusDot tone={VERDICT_META[prod.verdict].tone}>{VERDICT_META[prod.verdict].label}</StatusDot>
                ),
              },
              {
                title: '判定说明 / 字段方案',
                key: 'reason',
                width: 190,
                ellipsis: true,
                render: (_, prod) => (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' }}>
                    {prod.variant && (
                      <Tag className="m-0 flex-shrink-0">{prod.variant}</Tag>
                    )}
                    {prod.promotedSlots?.admissionLevel && (
                      <Tag className="m-0 flex-shrink-0">转正{prod.promotedSlots.admissionLevel}级</Tag>
                    )}
                    <Tooltip title={prod.reason}>
                      <span className="text-3 truncate">{prod.reason || ''}</span>
                    </Tooltip>
                    {(prod.targetFiles.length > 0 || prod.matchedFiles.length > 0) && prod.verdict !== 'unchanged' && (
                      <Button size="small" type="link" className="p-0 flex-shrink-0" onClick={() => void openMergeReview(prod.__idx)}>
                        字段方案
                      </Button>
                    )}
                  </span>
                ),
              },
              {
                title: '处理',
                key: 'decision',
                width: 138,
                render: (_, prod) => {
                  const decisionOptions = prod.verdict === 'new' && prod.matchedFiles.length > 0
                    ? [
                        { value: 'save' as const, label: '新批次独立入库' },
                        { value: 'merge' as const, label: '改为合并原活体' },
                        { value: 'skip' as const, label: '跳过' },
                      ]
                    : DECISION_OPTIONS[prod.verdict];
                  return (
                    <Select
                      size="small"
                      value={prod.decision}
                      style={{ width: 126 }}
                      onChange={(value: PreviewDecision) => {
                        const next = [...pendingProducts];
                        next[prod.__idx] = {
                          ...next[prod.__idx],
                          decision: value,
                          checked: value !== 'skip',
                        };
                        setPendingProducts(next);
                      }}
                      options={decisionOptions}
                    />
                  );
                },
              },
              {
                title: '目标活体 / 新文件名',
                key: 'target',
                width: 210,
                render: (_, prod) => (
                  prod.decision === 'merge' ? (
                    <Select
                      size="small"
                      mode={prod.matchKind === 'multi_slot_attach' ? 'multiple' : undefined}
                      maxTagCount="responsive"
                      showSearch
                      optionFilterProp="label"
                      style={{ width: '100%' }}
                      placeholder="选择归并目标活体"
                      value={prod.matchKind === 'multi_slot_attach' ? prod.targetFiles : (prod.targetFiles[0] ?? undefined)}
                      onChange={(val) => {
                        const arr = Array.isArray(val) ? val : (val ? [val] : []);
                        const next = [...pendingProducts];
                        next[prod.__idx] = { ...next[prod.__idx], targetFiles: arr, mergePlan: null };
                        setPendingProducts(next);
                      }}
                      options={
                        (prod.matchedFiles.length > 0
                          ? prod.matchedFiles
                          : liveAssetsSnapshot.map(i => i.fileName)
                        ).map(fn => ({ value: fn, label: fn.replace(/\.json$/i, '') }))
                      }
                    />
                  ) : (
                    <Input
                      size="small"
                      value={prod.customName ?? prod.name}
                      onChange={e => {
                        const next = [...pendingProducts];
                        next[prod.__idx] = { ...next[prod.__idx], customName: e.target.value };
                        setPendingProducts(next);
                      }}
                      placeholder="文件名"
                      onClick={e => e.stopPropagation()}
                      addonAfter=".json"
                    />
                  )
                ),
              },
              {
                title: '标签',
                key: 'tags',
                render: (_, prod) => (
                  <TagSelector
                    selected={prod.tags || []}
                    availableTags={allImportTags}
                    onChange={tags => {
                      const next = [...pendingProducts];
                      next[prod.__idx] = { ...next[prod.__idx], tags };
                      setPendingProducts(next);
                      setAllImportTags(prev => {
                        const merged = new Set(prev);
                        tags.forEach(t => merged.add(t));
                        return Array.from(merged).sort();
                      });
                    }}
                  />
                ),
              },
            ]}
          />
          <div className="mt-2 text-aux text-3">
            增量合并会原地更新活体（保留既有标签、别名与受控属性），原活体自动备份至版本历史且支持整批撤销。
          </div>
        </Modal>
      )}

      <ImportDiffModal
        open={diffState.open}
        baseFileName={diffState.baseFileName}
        targetName={diffState.targetName}
        base={diffState.base}
        target={diffState.target}
        onClose={() => setDiffState(prev => ({ ...prev, open: false, base: null, target: null }))}
      />

      <FieldMergeModal
        open={mergeModalState.open && mergeModalState.idx >= 0 && Boolean(pendingProducts[mergeModalState.idx])}
        liveFileName={
          mergeModalState.idx >= 0
            ? (pendingProducts[mergeModalState.idx]?.targetFiles[0] || pendingProducts[mergeModalState.idx]?.matchedFiles[0] || '')
            : ''
        }
        incomingName={mergeModalState.idx >= 0 ? (pendingProducts[mergeModalState.idx]?.name || '') : ''}
        plan={mergeModalState.idx >= 0 ? (pendingProducts[mergeModalState.idx]?.mergePlan ?? null) : null}
        onChangePlan={(nextPlan) => {
          setPendingProducts(prev => prev.map((row, i) => (
            i === mergeModalState.idx ? { ...row, mergePlan: nextPlan } : row
          )));
        }}
        onClose={() => setMergeModalState({ open: false, idx: -1 })}
      />
    </>
  );
};

// 批量操作栏组件
interface BatchOperationsBarProps {
  total: number;
  checkedCount: number;
  onSelectAll: (checked: boolean) => void;
  onBatchTag: (tags: string[]) => void;
  onBatchRename: (prefix: string, suffix: string) => void;
  allImportTags: string[];
}

const BatchOperationsBar: React.FC<BatchOperationsBarProps> = ({
  total, checkedCount, onSelectAll, onBatchTag, onBatchRename, allImportTags,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [batchTagInput, setBatchTagInput] = useState('');
  const [prefixInput, setPrefixInput] = useState('');
  const [suffixInput, setSuffixInput] = useState('');
  const allChecked = total > 0 && checkedCount === total;

  const handleApplyTag = () => {
    const tags = batchTagInput.split(/[,，、\s]+/).map(t => t.trim()).filter(Boolean);
    if (tags.length > 0) onBatchTag(tags);
    setBatchTagInput('');
  };

  const handleApplyRename = () => {
    onBatchRename(prefixInput, suffixInput);
  };

  return (
    // 批量栏是筛选行下的一条普通工具行，不再自带灰底框（框中框）
    <div className="mb-2">
      <div className="flex items-center gap-3 flex-wrap">
        {/* 与表头勾选不同：这里作用于全部分类（含当前筛选外的行） */}
        <Checkbox checked={allChecked} indeterminate={checkedCount > 0 && !allChecked}
          onChange={e => onSelectAll(e.target.checked)}>
          全选 <span className="text-3 tabular-nums">已选 {checkedCount} / {total}</span>
        </Checkbox>
        <Button onClick={() => setExpanded(!expanded)} icon={expanded ? <UpOutlined /> : <DownOutlined />} iconPosition="end">
          批量操作
        </Button>
      </div>

      {expanded && (
        <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* 批量加标签 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="text-2 whitespace-nowrap" style={{ width: 64 }}>批量标签</span>
            <Input
              value={batchTagInput}
              onChange={e => setBatchTagInput(e.target.value)}
              onPressEnter={handleApplyTag}
              placeholder="输入标签，逗号/空格分隔"
              style={{ flex: 1, minWidth: 120 }}
            />
            <Button onClick={handleApplyTag} disabled={!batchTagInput.trim()}>
              应用到已选
            </Button>
            {allImportTags.length > 0 && (() => {
            const groupsConfig = getAssetTagGroupsSync();
            // 「其他标签」是默认兜底分组，合并到「未分组」中，不单独显示
            const realGroups = groupsConfig.groups.filter(g => g.id !== '_default_other' && g.name !== '其他标签' && g.name !== '其他');
            const grouped = realGroups.map(g => ({ ...g, tags: g.tags.filter(t => allImportTags.includes(t)) })).filter(g => g.tags.length > 0);
            const defaultGroup = groupsConfig.groups.find(g => g.id === '_default_other' || g.name === '其他标签' || g.name === '其他');
            const knownSet = new Set(realGroups.flatMap(g => g.tags));
            const ungrouped = allImportTags.filter(t => !knownSet.has(t));
            // 把兜底分组的标签也归入未分组
            if (defaultGroup) {
              defaultGroup.tags.filter(t => allImportTags.includes(t)).forEach(t => { if (!ungrouped.includes(t)) ungrouped.push(t); });
            }
            return (
              <div className="flex flex-col gap-1 max-h-[100px] overflow-y-auto" style={{ marginTop: 4 }}>
                {grouped.map(g => (
                  <div key={g.id} className="flex items-start gap-1" style={{ marginBottom: 2 }}>
                    <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-3)', whiteSpace: 'nowrap', marginTop: 2, minWidth: 48 }}>{g.name}</span>
                    <div className="flex flex-wrap gap-1">
                      {g.tags.map(t => (
                        <Tag key={t} className="" style={{ margin: 0 }} onClick={() => onBatchTag([t])}>+{t}</Tag>
                      ))}
                    </div>
                  </div>
                ))}
                {ungrouped.length > 0 && (
                  <div className="flex items-start gap-1">
                    <span style={{ fontSize: 'var(--fs-caption)', color: 'var(--text-3)', whiteSpace: 'nowrap', marginTop: 2, minWidth: 48 }}>未分组</span>
                    <div className="flex flex-wrap gap-1">
                      {ungrouped.map(t => (
                        <Tag key={t} className="" style={{ margin: 0 }} onClick={() => onBatchTag([t])}>+{t}</Tag>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
          </div>

          {/* 批量命名 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="text-2 whitespace-nowrap" style={{ width: 64 }}>批量命名</span>
            <Input
              value={prefixInput}
              onChange={e => setPrefixInput(e.target.value)}
              placeholder="前缀"
              style={{ width: 100 }}
            />
            <span className="text-3">文件名</span>
            <Input
              value={suffixInput}
              onChange={e => setSuffixInput(e.target.value)}
              placeholder="后缀"
              style={{ width: 100 }}
            />
            <span className="text-3">.json</span>
            <Button onClick={handleApplyRename}
              disabled={!prefixInput && !suffixInput}>
              应用到已选
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default FileManager;
