import React, { useState, useMemo, useEffect, useRef, useCallback, useDeferredValue } from 'react';
import { Button, Checkbox, Drawer, Empty, Segmented, message, Select, Spin, Tooltip } from 'antd';
import { EditOutlined, ProfileOutlined } from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import SelectVehiclesHint from '../common/SelectVehiclesHint';
import { useVehicleStore } from '../../store/vehicleStore';
import { useSettingsStore } from '../../store/settingsStore';
import { useShallow } from 'zustand/react/shallow';
import ProductSourceSelector from './ProductSourceSelector';
import { buildRequiredBaseline } from '../../utils/requiredBaseline';
import { buildRepairContext, getAssetBackedSourceFile } from './quickRepair';
import RepairableValue from '../common/RepairableValue';
import DataTable from '../common/DataTable';
import ReportExportDropdown from '../common/ReportExportDropdown';
import ListToolbar from '../common/ListToolbar';
import CollapsibleContextBar from '../common/CollapsibleContextBar';
import GuideEmpty from '../common/GuideEmpty';
import SearchInput from '../common/SearchInput';
import { FilterItem } from '../common/ListToolbar';
import StatusDot from '../common/StatusDot';
import CountLabel from '../common/CountLabel';
import { exportCompareReport } from '../../utils/compareReport';
import type { ReportFormat } from '../../utils/reportExport';
import { getFieldGroupsSync } from '../../utils/fieldLists';
import { buildVehicleDisplayLabels, getVehicleProductName } from '../../utils/vehicleInstance';
import { useAssetAliasResolver } from '../../hooks/useAssetAliasResolver';
import { useModuleActive } from '../../hooks/useModuleActive';
import { getVehicleSelectionStates } from '../../utils/vehicleSelectionState';
import { buildCompareRows } from '../../utils/compareMatrix';
import type { CompareRow } from '../../utils/compareMatrix';
import CompareFileSummary from './CompareFileSummary';
import { summarizeCompareFiles, type CompareFileSummary as FileSummaryItem } from '../../utils/assetCompare';
import { useAssetActions } from './useAssetActions';
import { loadAssetMeta, type AssetMetaMap } from '../../utils/assetManager';
import { formatErrorMessage } from '../../utils/errorMessage';
import { useCompareBatchFieldEdit } from './useCompareBatchFieldEdit';

interface CompareViewProps {
    onGoRepair?: () => void;
    /** 跳到「车型资产」选车（前置提示里的直达按钮） */
    onGoPool?: () => void;
}

const CompareView: React.FC<CompareViewProps> = ({ onGoRepair, onGoPool }) => {
    const { uploadedFiles, assetFiles, activeAssets, selectedProductNames, localSelection, setLocalSelection, setPurifyProduct, setRepairContext, fieldGroupsVersion, assetLibraryPath, assetVersion, bumpAssetVersion } = useVehicleStore(useShallow(state => ({
        uploadedFiles: state.uploadedFiles,
        assetFiles: state.assetFiles,
        activeAssets: state.activeAssets,
        selectedProductNames: state.selectedProductNames,
        localSelection: state.currentCompareProducts,
        setLocalSelection: state.setCompareProducts,
        setPurifyProduct: state.setPurifyProduct,
        setRepairContext: state.setRepairContext,
        fieldGroupsVersion: state.fieldGroupsVersion,
        assetLibraryPath: state.assetLibraryPath,
        assetVersion: state.assetVersion,
        bumpAssetVersion: state.bumpAssetVersion,
    })));
    // 过滤状态
    const [diffFilter, setDiffFilter] = useState<'all' | 'diff' | 'same' | 'required'>('all');
    // 资产别名解析（只影响显示文案：表头/导出；不参与实例键与身份）
    const { resolver: aliasResolver } = useAssetAliasResolver();
    const [searchText, setSearchText] = useState('');
    const deferredSearchText = useDeferredValue(searchText);
    const [exporting, setExporting] = useState(false);
    const [summaryDrawerOpen, setSummaryDrawerOpen] = useState(false);
    const compareBarCollapsed = useSettingsStore(state => state.collapsedContextBars?.compare);
    /**
     * 字段组 = 必填基准（全局唯一一份，存 store）：
     * 选组 → 既筛出行集合，又用该组勾选的「必填」判定必填列；
     * 不选（`null`）→ 必填列 / 「必填」分段 / 隐藏无值豁免一律不出现。
     */
    const { requiredBaselineGroupId, setRequiredBaselineGroupId } = useVehicleStore(useShallow(state => ({
        requiredBaselineGroupId: state.requiredBaselineGroupId,
        setRequiredBaselineGroupId: state.setRequiredBaselineGroupId,
    })));
    const fieldGroupFilter = requiredBaselineGroupId ?? 'all';
    const [hideEmpty, setHideEmpty] = useState(true);
    // 忽略空/无/0/占位符差异：默认勾选，避免「— vs 无 / 0 / / / -」制造大量假差异
    const [ignoreEmptyEquivalents, setIgnoreEmptyEquivalents] = useState(true);
    // 按字段名合并（忽略分组）：解决同字段因导入归属总成不同被拆成两行、显出假差异
    const [mergeByFieldName, setMergeByFieldName] = useState(false);

    // 自动清理：已在待分析区中被移除的车型，同步踢出对比选择
    useEffect(() => {
        const valid = localSelection.filter(name => selectedProductNames.includes(name));
        if (valid.length !== localSelection.length) {
            setLocalSelection(valid);
        }
    }, [selectedProductNames, localSelection, setLocalSelection]);

    // 首次填充：本模块尚未选择车型时，自动从大纲中填充（仅一次，清空后不复填）
    const didInitialFill = useRef(false);
    useEffect(() => {
        if (!didInitialFill.current && localSelection.length === 0 && selectedProductNames.length > 0) {
            didInitialFill.current = true;
            setLocalSelection(selectedProductNames.length <= 5 ? [...selectedProductNames] : [selectedProductNames[0]]);
        }
    }, [selectedProductNames, localSelection, setLocalSelection]);

    const selectionStates = useMemo(
        () => getVehicleSelectionStates(uploadedFiles, localSelection, assetFiles, activeAssets),
        [uploadedFiles, localSelection, assetFiles, activeAssets]
    );

    // Build comparison matrix (supports 1+ products)
    // 默认合并 key 为「分组+参数名」：同名参数在不同总成下（如各传感器的"型号"）
    // 不能互相覆盖，否则每车只留最后一行的值，跨车对比会拿错总成的值来比。
    // 开启「按字段名合并」后改为只按 name 配对（冲突字段自动退回分组键，见 compareMatrix）。
    const comparisonData = useMemo<CompareRow[]>(() => {
        if (localSelection.length < 1) return [];

        return buildCompareRows(
            localSelection.map(instanceKey => ({
                instanceKey,
                params: selectionStates.get(instanceKey)?.data || [],
            })),
            { mergeByFieldName, ignoreEmptyEquivalents }
        );
    }, [localSelection, selectionStates, mergeByFieldName, ignoreEmptyEquivalents]);

    const pendingSelectionCount = useMemo(() => {
        return Array.from(selectionStates.values()).filter((state) => state.status === 'pending').length;
    }, [selectionStates]);

    // ===== 文件维度汇总（设计：资产治理补强，放在字段表之前） =====
    // 生命周期状态（历史版本/废弃）读 `_asset_meta.json`；动作走资产对象动作，落盘后
    // bumpAssetVersion，本 effect 随之重读，状态列自动刷新。
    const { setStatus } = useAssetActions({ focusedFile: null, onFocusFile: () => {} });
    const [assetMeta, setAssetMeta] = useState<AssetMetaMap>({});
    useEffect(() => {
        let cancelled = false;
        if (!assetLibraryPath) {
            setAssetMeta({});
            return;
        }
        loadAssetMeta(assetLibraryPath).then(meta => {
            if (!cancelled) setAssetMeta(meta);
        });
        return () => { cancelled = true; };
    }, [assetLibraryPath, assetVersion]);

    const fileSummary = useMemo(() => {
        if (localSelection.length < 1) return null;
        return summarizeCompareFiles(localSelection.map(instanceKey => ({
            instanceKey,
            params: selectionStates.get(instanceKey)?.data || [],
        })));
    }, [localSelection, selectionStates]);

    const summaryByKey = useMemo(() => {
        const map = new Map<string, FileSummaryItem>();
        fileSummary?.rows.forEach(row => map.set(row.instanceKey, row));
        return map;
    }, [fileSummary]);

    const statusByFile = useMemo(() => {
        const map: Record<string, 'superseded' | 'deprecated' | undefined> = {};
        Object.entries(assetMeta).forEach(([fileName, meta]) => {
            if (meta.status) map[fileName] = meta.status;
        });
        return map;
    }, [assetMeta]);

    /** 「清除筛选」只看筛选行（差异视图/字段组/搜索）；③ 段两个显示开关不算 */
    const filtersActive = diffFilter !== 'all' || fieldGroupFilter !== 'all' || searchText.trim() !== '';

    /**
     * 必填基准 = 当前选中的字段组（同一份数据：选组既筛行又定必填）。
     * 选「全部字段」时没有基准：必填列、「必填」分段、隐藏无值豁免一律不出现。
     */
    const requiredBaseline = useMemo(
        () => buildRequiredBaseline(requiredBaselineGroupId),
        [requiredBaselineGroupId, fieldGroupsVersion],
    );
    const isRequired = useCallback(
        (name: string) => requiredBaseline?.has(name) ?? false,
        [requiredBaseline],
    );

    // 基准组被取消（切回「全部字段」）时，「必填」视图失去意义——回落「全部」，
    // 否则分段选中项已不存在、列表会被筛成空表却不解释原因。
    useEffect(() => {
        if (!requiredBaseline) setDiffFilter(prev => (prev === 'required' ? 'all' : prev));
    }, [requiredBaseline]);

    // 过滤后的数据
    const filteredData = useMemo(() => {
        let data = comparisonData;
        const fieldGroup = getFieldGroupsSync().find((group) => group.id === fieldGroupFilter);

        if (fieldGroup) {
            const fieldSet = new Set(fieldGroup.fields);
            data = data.filter((row) => fieldSet.has(row.name));
        }

        // 默认隐藏全空行；必填行豁免——待填报项不能被藏掉（没有基准时无豁免）
        if (hideEmpty) {
            data = data.filter(r => r.hasAnyValue || isRequired(r.name));
        }

        // 差异/一致/必填过滤
        if (diffFilter === 'diff') {
            data = data.filter(r => r.hasDiff);
        } else if (diffFilter === 'same') {
            data = data.filter(r => !r.hasDiff);
        } else if (diffFilter === 'required') {
            data = data.filter(r => isRequired(r.name));
        }

        // 搜索过滤（useDeferredValue 保证大表输入跟手）
        if (deferredSearchText.trim()) {
            const kw = deferredSearchText.trim().toLowerCase();
            data = data.filter(r =>
                r.name.toLowerCase().includes(kw) ||
                r.group.toLowerCase().includes(kw) ||
                localSelection.some(p => String((r as Record<string, unknown>)[p] || '').toLowerCase().includes(kw))
            );
        }

        return data;
    }, [comparisonData, diffFilter, hideEmpty, deferredSearchText, localSelection, fieldGroupFilter, fieldGroupsVersion, isRequired]);

    const fieldGroupOptions = useMemo(
        () => [{ value: 'all', label: '全部字段' }, ...getFieldGroupsSync().map((group) => ({ value: group.id, label: group.name }))],
        [fieldGroupsVersion]
    );

    const assetSourceByProduct = useMemo(() => {
        const map = new Map<string, string>();
        localSelection.forEach(instanceKey => {
            const sourceFile = getAssetBackedSourceFile(assetFiles, instanceKey);
            if (sourceFile) map.set(instanceKey, sourceFile);
        });
        return map;
    }, [assetFiles, localSelection]);
    const selectionDisplayLabels = useMemo(
        () => buildVehicleDisplayLabels(localSelection, aliasResolver),
        [localSelection, aliasResolver]
    );
    /** 文件维度表的「文件」列：与字段表列头同一套显示名 */
    const summaryLabels = useMemo(() => {
        const map = new Map<string, string>();
        localSelection.forEach(key => {
            map.set(key, selectionDisplayLabels.get(key)?.shortLabel || getVehicleProductName(key));
        });
        return map;
    }, [localSelection, selectionDisplayLabels]);

    const triggerRepair = useCallback((instanceKey: string, fieldName: string) => {
        const sourceFileName = assetSourceByProduct.get(instanceKey);
        if (!sourceFileName) return;

        setRepairContext(buildRepairContext('compare', instanceKey, sourceFileName, 'diff', fieldName));
        setPurifyProduct(instanceKey);
        onGoRepair?.();
    }, [assetSourceByProduct, setRepairContext, setPurifyProduct, onGoRepair]);

    const {
        canBatchEdit,
        assetTargetCount,
        openRowBatchEdit,
        batchFieldEditorDrawer,
    } = useCompareBatchFieldEdit({
        assetLibraryPath,
        localSelection,
        assetFiles,
        assetSourceByProduct,
        comparisonData,
        mergeByFieldName,
        bumpAssetVersion,
    });

    // 混合视图（全部/必填）下才区分差异行与一致行；纯差异视图全行都是差异，保持干净白底免去满屏橙噪
    const isMixedDiffView = diffFilter === 'all' || diffFilter === 'required';

    const isMultiCar = localSelection.length >= 4;
    const groupColWidth = isMultiCar ? 104 : 120;
    const nameColWidth = isMultiCar ? 156 : 176;
    const fixedLeftWidth = groupColWidth + nameColWidth + (requiredBaseline ? 56 : 0);
    const tableScrollX = useMemo(() => {
        const perVehicleWidth = localSelection.length <= 2 ? 320 : isMultiCar ? 200 : 240;
        return fixedLeftWidth + Math.max(1, localSelection.length) * perVehicleWidth;
    }, [fixedLeftWidth, localSelection.length, isMultiCar]);

    // Dynamic columns
    const columns = useMemo(() => {
        const dynamicCols: ColumnsType<CompareRow> = [
            {
                title: '分组',
                dataIndex: 'group',
                key: 'group',
                width: groupColWidth,
                fixed: 'left',
                ellipsis: { showTitle: false },
                // 分组是归属信息，不是状态：单行截断保 40px 恒定行高，悬停看全名
                render: (text: string, record: CompareRow) =>
                    record.groups && record.groups.length > 1 ? (
                        <Tooltip title={`合并自：${record.groups.join('、')}`}>
                            <span className="block truncate text-caption text-3 underline decoration-dotted underline-offset-2">{text}</span>
                        </Tooltip>
                    ) : (
                        <span className="block truncate text-caption text-3" title={text}>{text}</span>
                    ),
            },
            {
                title: '参数名',
                dataIndex: 'name',
                key: 'name',
                width: nameColWidth,
                fixed: 'left',
                ellipsis: { showTitle: false },
                render: (text: string, record: CompareRow) => (
                    <div className="group/param-name flex items-center justify-between gap-1 min-w-0">
                        <span className="block truncate text-body font-medium text-1" title={text}>{text}</span>
                        {canBatchEdit && (
                            <Tooltip title={`批量修复此字段（${assetTargetCount} 台资产）`}>
                                <Button
                                    size="small"
                                    type="text"
                                    aria-label={`批量修复 ${text}`}
                                    icon={<EditOutlined className="text-[12px]" />}
                                    className="!w-5 !h-5 !min-w-0 !p-0 shrink-0 opacity-0 group-hover/param-name:opacity-100 focus:opacity-100 text-3 hover:text-brand"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        openRowBatchEdit(record);
                                    }}
                                />
                            </Tooltip>
                        )}
                    </div>
                ),
            },
        ];

        // 必填列只在选定字段组（= 必填基准）时出现：没有基准就没有「必填」这回事，
        // 整列收起比给每一行画「—」更诚实（V5.6 起不再有内置必填清单）。
        if (requiredBaseline) {
            dynamicCols.push({
                title: '必填',
                key: 'required',
                width: 56,
                fixed: 'left',
                render: (_: unknown, record: { name: string }) =>
                    isRequired(record.name) ? <StatusDot tone="warning">是</StatusDot> : <span className="text-3">—</span>,
            });
        }

        const useFluidVehicleWidth = localSelection.length <= 2;

        localSelection.forEach(instanceKey => {
            const labelInfo = selectionDisplayLabels.get(instanceKey);
            const shortLabel = labelInfo?.shortLabel || getVehicleProductName(instanceKey);
            const fullLabel = labelInfo?.fullLabel || shortLabel;
            const summary = summaryByKey.get(instanceKey);
            const unionSize = fileSummary?.unionSize ?? 0;

            const tooltipLines: string[] = [fullLabel];
            if (summary && pendingSelectionCount === 0) {
                tooltipLines.push(`有效字段 ${summary.effective} / 并集 ${unionSize}（${Math.round(summary.coverage * 100)}% · 已填 ${summary.filled} · 占位 ${summary.placeholder}）`);
                const metaParts = [
                    summary.profile.manufacturer && `品牌：${summary.profile.manufacturer}`,
                    summary.profile.announceNo && `公告号：${summary.profile.announceNo}`,
                    summary.profile.batteryBrand && `电池：${summary.profile.batteryBrand}`,
                    summary.profile.capacity && `电量：${summary.profile.capacity}`,
                    summary.profile.admissionLevel && `等级：${summary.profile.admissionLevel}`,
                ].filter(Boolean) as string[];
                if (metaParts.length > 0) tooltipLines.push(metaParts.join(' · '));
            }

            dynamicCols.push({
                title: (
                    <div className="min-w-0 flex flex-col leading-tight">
                        <Tooltip
                            title={<div className="space-y-0.5">{tooltipLines.map((line, i) => <div key={i}>{line}</div>)}</div>}
                            placement="topLeft"
                        >
                            <span className="block truncate font-semibold text-1 leading-tight">
                                {shortLabel}
                            </span>
                        </Tooltip>
                        {summary && pendingSelectionCount === 0 && (
                            <div className="flex items-center gap-1 text-caption font-normal text-3 tabular-nums leading-tight truncate mt-0.5">
                                <span>{summary.effective} 项 · {Math.round(summary.coverage * 100)}%</span>
                                {localSelection.length >= 2 && summary.identicalToBaseline && (
                                    <span className="text-[var(--info-text)]">一致</span>
                                )}
                                {localSelection.length >= 2 && !summary.isBaseline && !summary.identicalToBaseline && summary.diffCount > 0 && (
                                    <span>· 差 {summary.diffCount}</span>
                                )}
                                {localSelection.length >= 3 && summary.isBaseline && (
                                    <span className="text-2">基准</span>
                                )}
                            </div>
                        )}
                    </div>
                ),
                dataIndex: instanceKey,
                key: instanceKey,
                width: useFluidVehicleWidth ? undefined : (isMultiCar ? 200 : 240),
                fixed: undefined,
                ellipsis: { showTitle: false },
                render: (text: string, record: CompareRow) => {
                    const isRepairable = assetSourceByProduct.has(instanceKey);
                    if (!text) return <span className="text-3">—</span>;
                    const valueTone = isMixedDiffView && !record.hasDiff ? 'text-2' : 'text-1';
                    const textClass = `block truncate ${valueTone}`;
                    if (record.hasDiff && isRepairable) {
                        return (
                            <RepairableValue
                                value={<span className={textClass}>{text}</span>}
                                className="-mx-1.5 flex max-w-full overflow-hidden"
                                repairable={true}
                                hint={`${text} · 点击修复源数据`}
                                onRepair={() => triggerRepair(instanceKey, record.name)}
                            />
                        );
                    }
                    return <div className={textClass} title={text}>{text}</div>;
                }
            });
        });

        return dynamicCols;
    }, [
        localSelection,
        selectionDisplayLabels,
        summaryByKey,
        fileSummary?.unionSize,
        pendingSelectionCount,
        requiredBaseline,
        isRequired,
        isMixedDiffView,
        isMultiCar,
        groupColWidth,
        nameColWidth,
        assetSourceByProduct,
        triggerRepair,
        canBatchEdit,
        assetTargetCount,
        openRowBatchEdit,
    ]);

    const { diffCount, sameCount, requiredCount } = useMemo(() => {
        let diff = 0, same = 0, req = 0;
        comparisonData.forEach(r => {
            if (r.hasDiff) diff++; else same++;
            if (isRequired(r.name)) req++;
        });
        return { diffCount: diff, sameCount: same, requiredCount: req };
    }, [comparisonData, isRequired]);

    // 勾选「隐藏无值字段」后实际被藏掉的行数：全空且非必填
    const emptyHideableCount = useMemo(
        () => comparisonData.filter(r => !r.hasAnyValue && !isRequired(r.name)).length,
        [comparisonData, isRequired]
    );

    // 表体高度实测：卡片自身永不滚动（overflow-hidden），表体是唯一纵向滚动容器，
    // 表头/冻结列因此始终可见。可用高度必须从视口反推（视口底 − 表顶 − Footer/边距），
    // 不能用「包裹层高度 − 表体高度」——表体高度决定卡片高度、卡片高度又决定包裹层高度，
    // 环形测量会形成负反馈一路缩到下限。
    const tableWrapRef = useRef<HTMLDivElement>(null);
    const [tableBodyHeight, setTableBodyHeight] = useState(360);
    const hasCompareRows = comparisonData.length > 0;
    const moduleActive = useModuleActive();

    useEffect(() => {
        const el = tableWrapRef.current;
        if (!el || !hasCompareRows || !moduleActive) return;
        const update = () => {
            if (el.offsetParent === null) return;
            const footer = document.querySelector<HTMLElement>('.ant-layout-footer');
            const below = (footer?.offsetHeight ?? 0) + 14; // Content 下内边距 + 卡片边框余量
            const available = Math.floor(window.innerHeight - el.getBoundingClientRect().top - below);
            const head = el.querySelector<HTMLElement>('.ant-table-header, .ant-table-thead');
            const pag = el.querySelector<HTMLElement>('.ant-pagination');
            const reserved = (head?.offsetHeight ?? 0) + (pag ? pag.offsetHeight + 40 : 0);
            setTableBodyHeight(Math.max(160, available - reserved));
        };
        update();
        const timer = window.setTimeout(update, 0);
        const ro = new ResizeObserver(update);
        ro.observe(el);
        if (el.parentElement) ro.observe(el.parentElement);
        window.addEventListener('resize', update);
        return () => {
            window.clearTimeout(timer);
            ro.disconnect();
            window.removeEventListener('resize', update);
        };
    }, [hasCompareRows, moduleActive, compareBarCollapsed, localSelection.length]);

    // 4. UX 提升: 切换对比车型时自动切一次「仅看差异」；之后不再因数据体检修复改写 diffCount 而强行抢走用户当前视图
    const selectionKey = localSelection.join(',');
    const autoSwitchedForRef = useRef<string>('');
    useEffect(() => {
        if (localSelection.length <= 1) {
            autoSwitchedForRef.current = selectionKey;
            setDiffFilter('all');
            return;
        }
        if (autoSwitchedForRef.current === selectionKey) return;
        if (diffCount > 0) {
            autoSwitchedForRef.current = selectionKey;
            setDiffFilter('diff');
        } else if (pendingSelectionCount === 0) {
            autoSwitchedForRef.current = selectionKey;
            setDiffFilter('all');
        }
    }, [selectionKey, localSelection.length, diffCount, pendingSelectionCount]);

    // 报告导出：自包含 HTML / Markdown
    const handleExportReport = async (format: ReportFormat) => {
        if (exporting) return;
        if (comparisonData.length === 0) { message.warning('暂无对比数据'); return; }

        setExporting(true);
        const hide = message.loading('正在生成报告…', 0);
        try {
            const fileName = await exportCompareReport(format, {
                rows: comparisonData,
                columns: localSelection.map((n) => ({
                    key: n,
                    label: selectionDisplayLabels.get(n)?.shortLabel || getVehicleProductName(n),
                })),
                // 报告里的「必填」标记与页面同源；没有基准就整列不写
                requiredFieldNames: requiredBaseline
                    ? comparisonData.filter(r => isRequired(r.name)).map(r => r.name)
                    : null,
            });
            hide();
            message.success(`报告已导出：${fileName}`);
        } catch (e) {
            hide();
            console.error('Report export failed:', e);
            message.error(formatErrorMessage('报告导出失败', e));
        } finally {
            setExporting(false);
        }
    };

    const compareSummary = useMemo(() => {
        if (localSelection.length === 0) return '尚未选择对比车型';
        const labels = localSelection.map(
            (key) => selectionDisplayLabels.get(key)?.shortLabel || getVehicleProductName(key),
        );
        if (labels.length === 2) {
            return (
                <span className="inline-flex items-center gap-1.5 min-w-0">
                    <span className="truncate text-1 font-medium">{labels[0]}</span>
                    <span className="text-3 text-caption shrink-0">vs</span>
                    <span className="truncate text-1 font-medium">{labels[1]}</span>
                </span>
            );
        }
        const preview = labels.slice(0, 3).join('、');
        return labels.length > 3
            ? `${preview} 等 ${labels.length} 款`
            : preview;
    }, [localSelection, selectionDisplayLabels]);

    return (
        <div className="flex flex-col gap-2.5 h-full min-h-0">
            {selectedProductNames.length === 0 && (
                <SelectVehiclesHint onGoPool={onGoPool} />
            )}

            {/* 上下文选车区：已有对比车型时默认折叠成 36px 摘要条，最大化下方参数对比可视区 */}
            <CollapsibleContextBar
                storageKey="compare"
                title="对比车型"
                count={localSelection.length}
                summary={compareSummary}
                defaultCollapsed={localSelection.length > 0}
                expandLabel="更换车型"
            >
                <ProductSourceSelector
                    value={localSelection}
                    onChange={names => setLocalSelection(Array.isArray(names) ? names : names ? [names] : [])}
                    placeholder="从已选车型中选择进行对比…"
                />
            </CollapsibleContextBar>

            {/* Results Area
               maxHeight + isolation：结果表在自己的卡片内滚动，不让整页滚动。
               WebKit（Tauri 的 WKWebView）下，页面级滚动 + 表格冻结列(sticky) 会留下
               合成层残影，把左三列画到顶部标题栏之上，看起来像一个浮窗。
               锁定卡片高度后页面不再滚动；isolation 兜底：即便残影出现，
               表格层也永远被限制在卡片堆叠上下文内，盖不到 sticky 顶栏（z-50）。 */}
            <ListToolbar
                className="flex-1 min-h-0"
                fill
                padded={false}
                /* isolation：WebKit（Tauri 的 WKWebView）下页面级滚动 + 表格冻结列(sticky)
                   会留下合成层残影，把左三列画到顶部标题栏之上。隔离层兜底：
                   即便残影出现，表格层也永远被限制在卡片堆叠上下文内，盖不到 z-50 顶栏。 */
                style={{ isolation: 'isolate' }}
                title="对比结果"
                count={{ shown: filteredData.length, total: comparisonData.length }}
                actions={
                    <>
                        {pendingSelectionCount > 0 && (
                            <StatusDot tone="info">同步中 {pendingSelectionCount} 款</StatusDot>
                        )}
                        {fileSummary && localSelection.length >= 2 && pendingSelectionCount === 0 && (
                            <Tooltip title="查看各车型完整度、公告号与核心档案明细">
                                <Button
                                    icon={<ProfileOutlined />}
                                    onClick={() => setSummaryDrawerOpen(true)}
                                >
                                    数据概览
                                </Button>
                            </Tooltip>
                        )}
                        {/* §5.1：同一动作一屏内只出现一次——此前这里与上方选择卡各有一个
                            「导出报告」，已删掉上方那个，只保留本处（唯一入口） */}
                        <ReportExportDropdown onExport={handleExportReport} disabled={comparisonData.length === 0} />
                    </>
                }
                filters={
                    <>
                        <Segmented
                            value={diffFilter}
                            onChange={v => setDiffFilter(v as typeof diffFilter)}
                            options={[
                                { label: <CountLabel label="全部" count={comparisonData.length} />, value: 'all' },
                                { label: <CountLabel label="差异" count={diffCount} />, value: 'diff' },
                                { label: <CountLabel label="一致" count={sameCount} />, value: 'same' },
                                // 「必填」分段只在选定字段组时才有意义（无基准时每一项都是 0）
                                ...(requiredBaseline
                                    ? [{ label: <CountLabel label="必填" count={requiredCount} />, value: 'required' }]
                                    : []),
                            ]}
                        />
                        <FilterItem label="字段组">
                            <Select
                                title="选中的字段组同时决定必填判定：只认该组勾选的「必填」；选「全部字段」时不判定必填"
                                /* 基准组可能已被删（别处删组/换了库）——此时按「全部字段」显示，不留一个对不上的 id */
                                value={requiredBaseline ? requiredBaseline.groupId : 'all'}
                                onChange={(v: string) => setRequiredBaselineGroupId(v === 'all' ? null : v)}
                                options={fieldGroupOptions}
                                style={{ width: 180 }}
                            />
                        </FilterItem>
                        {filtersActive && (
                            <Button
                                type="link"
                                size="small"
                                className="px-0"
                                onClick={() => { setDiffFilter('all'); setRequiredBaselineGroupId(null); setSearchText(''); }}
                            >
                                清除筛选
                            </Button>
                        )}
                        <span className="ml-auto" />
                        <SearchInput
                            width="sm"
                            placeholder="搜索参数名或值"
                            value={searchText}
                            onChange={setSearchText}
                        />
                    </>
                }
                display={
                    /* ③ 显示选项：只改呈现不改数据集合，故与筛选分开成段（§4.1）。
                       此前这两个 Checkbox 混在筛选行里，是「版本对比看起来最乱」的根因。 */
                    <>
                        <Checkbox
                            checked={hideEmpty}
                            onChange={e => setHideEmpty(e.target.checked)}
                        >
                            <CountLabel label="隐藏无值字段" count={emptyHideableCount > 0 ? emptyHideableCount : undefined} />
                        </Checkbox>
                        <Tooltip title="空、无、0、/、-、— 等视为一致，不计入差异" mouseEnterDelay={0.5}>
                            <Checkbox
                                checked={ignoreEmptyEquivalents}
                                onChange={e => setIgnoreEmptyEquivalents(e.target.checked)}
                            >
                                忽略空/无/占位差异
                            </Checkbox>
                        </Tooltip>
                        <Tooltip title="忽略分组，只按参数名配对；同名字段在任一车型内取值冲突时不合并" mouseEnterDelay={0.5}>
                            <Checkbox
                                checked={mergeByFieldName}
                                onChange={e => setMergeByFieldName(e.target.checked)}
                            >
                                按字段名合并
                            </Checkbox>
                        </Tooltip>
                    </>
                }
            >
                {comparisonData.length > 0 ? (
                    <div ref={tableWrapRef} className="flex-1 min-h-0">
                        {filteredData.length === 0 && filtersActive ? (
                            <GuideEmpty
                                title="没有匹配的对比参数"
                                description="试试调整搜索词或清除筛选条件"
                                action={
                                    <Button onClick={() => { setDiffFilter('all'); setRequiredBaselineGroupId(null); setSearchText(''); }}>
                                        清除筛选
                                    </Button>
                                }
                            />
                        ) : (
                            <DataTable
                                dataSource={filteredData}
                                columns={columns}
                                rowKey="key"
                                tableLayout="fixed"
                                scrollX={tableScrollX}
                                rowClassName={(record: CompareRow) => (isMixedDiffView && record.hasDiff ? 'compare-diff-row' : '')}
                                scrollY={tableBodyHeight}
                                resetPageKey={`${diffFilter}|${fieldGroupFilter}|${hideEmpty}|${ignoreEmptyEquivalents}|${mergeByFieldName}|${deferredSearchText}`}
                            />
                        )}
                    </div>
                ) : pendingSelectionCount > 0 ? (
                    <div className="flex flex-col items-center justify-center h-full min-h-[220px] gap-3 text-center">
                        <Spin />
                        <div className="text-body text-2">正在同步 {pendingSelectionCount} 款车型数据…</div>
                        <div className="text-aux text-3">资产数据加载完成后会自动显示对比结果</div>
                    </div>
                ) : (
                    <div className="flex items-center justify-center h-full min-h-[220px]">
                        <Empty description={localSelection.length < 1 ? '请选择至少 1 个车型' : '暂无可对比数据'} />
                    </div>
                )}
            </ListToolbar>

            <Drawer
                title="对比车型数据概览"
                open={summaryDrawerOpen}
                onClose={() => setSummaryDrawerOpen(false)}
                size={920}
                destroyOnHidden
            >
                {fileSummary && (
                    <CompareFileSummary
                        embedded
                        rows={fileSummary.rows}
                        labels={summaryLabels}
                        contentClassCount={fileSummary.contentClassCount}
                        unionSize={fileSummary.unionSize}
                        statusByFile={statusByFile}
                        onSetStatus={(fileName, status) => { void setStatus({ fileName }, status); }}
                    />
                )}
            </Drawer>
            {batchFieldEditorDrawer}
        </div>
    );
};

export default CompareView;
