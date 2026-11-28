import React, { useCallback, useState, useMemo, useEffect, useRef, useSyncExternalStore, useDeferredValue } from 'react';
import { Select, Button, Input, Modal, Tooltip, message, Alert, Popover, Dropdown, Space } from 'antd';
import { formatErrorMessage } from '../../utils/errorMessage';
import { warnLibraryPathMissing } from '../../utils/libraryPathPrompt';
import { FilterItem } from '../common/ListToolbar';
import ListToolbar from '../common/ListToolbar';
import SearchInput from '../common/SearchInput';
import FacetChips from '../common/FacetChips';
import DataTable from '../common/DataTable';
import GuideEmpty from '../common/GuideEmpty';
import RowActions from '../common/RowActions';
import { SaveOutlined, WarningOutlined, DeleteOutlined, PlusOutlined, EditOutlined, ProfileOutlined, InfoCircleOutlined, DownOutlined } from '@ant-design/icons';
import SelectVehiclesHint from '../common/SelectVehiclesHint';
import { useVehicleStore } from '../../store/vehicleStore';
import { useShallow } from 'zustand/react/shallow';
import { getEnumValuesSync, isEnumDataLoaded, preloadEnumData, getAllAttributeNames, isKnownAttributeName, subscribeEnumData, getEnumDataVersion } from '../../utils/attributeEnums';
import { summarizePurifyAnomalies, buildAnomalyChips, buildDictHint, hasPurifyFilters } from './purifyAnomaly';
import { getFieldGroupsSync } from '../../utils/fieldLists';
import Fuse from 'fuse.js';
import type { VehicleParameter } from '../../types';
import SaveAssetModal from '../AssetLibrary/SaveAssetModal';
import { loadAssetFile, checkAssetExists } from '../../utils/assetManager';
import { commitSingleAsset } from '../../utils/assetCommit';
import { getAssetBackedSourceFile } from '../ParameterWorkbench/quickRepair';
import type { RepairSourceModule } from '../../types';
import { buildVehicleDisplayLabels, buildVehicleInstanceKey, buildVehicleOptionLabel, getVehicleProductName } from '../../utils/vehicleInstance';
import { useAssetAliasResolver } from '../../hooks/useAssetAliasResolver';
import { getVehicleSelectionState } from '../../utils/vehicleSelectionState';
import { applySyncToParams, buildReferenceIndex, computeRowDiff, matchReference, type ReferenceIndex, type RowDiff } from '../../utils/vehicleFieldDiff';
import { ReferenceProductSelect, RowSyncButton, SyncAllButton } from './ReferenceSync';

interface DataPurifyViewProps {
    onReturnToSource?: (sourceModule: RepairSourceModule) => void;
    /** 跳到「车型资产」选车（未选车时的前置提示） */
    onGoPool?: () => void;
}

/**
 * 单元格就地编辑输入框：键入过程只改局部 draft，失焦或 Enter 才提交回 500 行主表，
 * 避免每敲一字重算全表异常/差异并重绘整表；按 Escape 放弃修改并退出编辑态。
 */
const PurifyInlineInput: React.FC<{
    initialValue: string;
    placeholder?: string;
    onCommit: (next: string) => void;
    onClose: () => void;
}> = ({ initialValue, placeholder, onCommit, onClose }) => {
    const [draft, setDraft] = useState(initialValue);
    const doneRef = useRef(false);

    const commitAndClose = () => {
        if (doneRef.current) return;
        doneRef.current = true;
        if (draft !== initialValue) onCommit(draft);
        onClose();
    };

    return (
        <Input
            autoFocus
            size="small"
            value={draft}
            placeholder={placeholder}
            style={{ flex: 1, minWidth: 0 }}
            onChange={e => setDraft(e.target.value)}
            onBlur={commitAndClose}
            onPressEnter={commitAndClose}
            onKeyDown={e => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    doneRef.current = true;
                    onClose();
                }
            }}
        />
    );
};

const DataPurifyView: React.FC<DataPurifyViewProps> = ({ onReturnToSource, onGoPool }) => {
    const { 
        uploadedFiles, 
        selectedProductNames, 
        assetLibraryPath,
        selectedProduct,
        setSelectedProduct,
        referenceProduct,
        setReferenceProduct,
        assetFiles,
        activeAssets,
        repairContext,
        clearRepairContext,
        fieldGroupsVersion,
        bumpAssetVersion,
        addActiveAsset,
        removeActiveAsset,
        setAssetFiles,
    } = useVehicleStore(useShallow(state => ({
        uploadedFiles: state.uploadedFiles,
        selectedProductNames: state.selectedProductNames,
        assetLibraryPath: state.assetLibraryPath,
        selectedProduct: state.currentPurifyProduct,
        setSelectedProduct: state.setPurifyProduct,
        referenceProduct: state.purifyReferenceProduct,
        setReferenceProduct: state.setPurifyReferenceProduct,
        assetFiles: state.assetFiles,
        activeAssets: state.activeAssets,
        repairContext: state.repairContext,
        clearRepairContext: state.clearRepairContext,
        fieldGroupsVersion: state.fieldGroupsVersion,
        bumpAssetVersion: state.bumpAssetVersion,
        addActiveAsset: state.addActiveAsset,
        removeActiveAsset: state.removeActiveAsset,
        setAssetFiles: state.setAssetFiles,
    })));
    const [purifyParams, setPurifyParams] = useState<VehicleParameter[]>([]);
    const [enumLoaded, setEnumLoaded] = useState(isEnumDataLoaded());
    const [saveModalVisible, setSaveModalVisible] = useState(false);
    const [isExistingAsset, setIsExistingAsset] = useState(false);
    const [saving, setSaving] = useState(false);

    // 字典变更（资产目录挂载 / 字段与词表导入）→ 版本号 +1 → 下方派生全部重算
    const enumVersion = useSyncExternalStore(subscribeEnumData, getEnumDataVersion);

    // 动态计算标准字段集（仅限枚举字典）
    const { allStandardFields, standardFieldsFuse } = useMemo(() => {
        const fields = enumLoaded ? getAllAttributeNames() : [];
        const fuse = new Fuse(fields.map(f => ({ name: f })), {
            keys: ['name'],
            threshold: 0.6,
        });
        return { allStandardFields: fields, standardFieldsFuse: fuse };
    // enumVersion 不在函数体内读取，但字典内容随它变化 → 必须作为重算信号
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enumLoaded, enumVersion]);
    /** 字典为空（未配置 / 未载入）时不判字段名：否则每个参数名都会被标成「不在词表」 */
    const dictReady = allStandardFields.length > 0;

    // 过滤状态
    const [filterGroup, setFilterGroup] = useState<string | undefined>(undefined);
    const [paramSearch, setParamSearch] = useState('');
    const [quickFilter, setQuickFilter] = useState<'none' | 'anomaly' | 'name' | 'value' | 'diff'>('none');
    const [fieldGroupFilter, setFieldGroupFilter] = useState<string>('all');
    const [manualValueRows, setManualValueRows] = useState<Set<string>>(new Set());

    // 预加载枚举数据
    useEffect(() => {
        if (!enumLoaded) {
            preloadEnumData().then(() => setEnumLoaded(true));
        }
    }, [enumLoaded]);

    // 默认选中第一个产品
    useEffect(() => {
        if (!selectedProduct && selectedProductNames.length > 0) {
            setSelectedProduct(selectedProductNames[0]);
        }
    }, [selectedProductNames, selectedProduct]);

    useEffect(() => {
        if (repairContext?.productName && repairContext.productName !== selectedProduct) {
            setSelectedProduct(repairContext.productName);
        }
    }, [repairContext, selectedProduct, setSelectedProduct]);

    const targetFieldName = repairContext?.productName === selectedProduct ? repairContext.fieldName : undefined;
    const selectedProductName = selectedProduct ? getVehicleProductName(selectedProduct) : '未知车型';
    const { resolver: aliasResolver } = useAssetAliasResolver();
    const selectedProductDisplayLabels = useMemo(
        () => buildVehicleDisplayLabels(selectedProductNames, aliasResolver),
        [selectedProductNames, aliasResolver]
    );
    const selectedProductState = useMemo(
        () => selectedProduct ? getVehicleSelectionState(uploadedFiles, selectedProduct, assetFiles, activeAssets) : null,
        [uploadedFiles, selectedProduct, assetFiles, activeAssets]
    );
    const currentAssetFileName = useMemo(() => {
        if (!selectedProduct) return null;
        if (repairContext?.productName === selectedProduct) return repairContext.sourceFileName;
        return getAssetBackedSourceFile(assetFiles, selectedProduct);
    }, [assetFiles, repairContext, selectedProduct]);

    // 参考车型：与待体检车型相同时无意义，视为未设置
    const effectiveReferenceProduct = referenceProduct && referenceProduct !== selectedProduct ? referenceProduct : null;

    // 参考车型数据取自已保存的资产/上传数据（purifyParams 只装当前车型）
    const referenceData = useMemo(() => {
        if (!effectiveReferenceProduct) return [] as VehicleParameter[];
        const state = getVehicleSelectionState(uploadedFiles, effectiveReferenceProduct, assetFiles, activeAssets);
        return state.status === 'ready' ? state.data : [];
    }, [uploadedFiles, effectiveReferenceProduct, assetFiles, activeAssets]);

    const referenceIndex: ReferenceIndex | null = useMemo(
        () => (effectiveReferenceProduct ? buildReferenceIndex(referenceData) : null),
        [effectiveReferenceProduct, referenceData]
    );

    const [isDirty, setIsDirty] = useState(false);

    // 当所选产品变化时，初始化净化列表
    useEffect(() => {
        if (selectedProduct) {
            const data = selectedProductState?.status === 'ready' ? selectedProductState.data : [];
            // 深拷贝脱离 store；structuredClone 比 JSON 往返快且保留原始类型
            setPurifyParams(structuredClone(data));
            setIsDirty(false);
            
            // 检查资产库中是否存在同名文件
            if (assetLibraryPath) {
                checkAssetExists(assetLibraryPath, currentAssetFileName || selectedProductName).then(setIsExistingAsset);
            }
        } else {
            setPurifyParams([]);
            setIsDirty(false);
            setIsExistingAsset(false);
        }
    }, [selectedProduct, selectedProductState, assetLibraryPath, currentAssetFileName, selectedProductName]);

    /** 切换待体检车型前若有未保存修改，先弹确认避免静默丢失 */
    const handleSelectProduct = useCallback((next: string) => {
        if (next === selectedProduct) return;
        if (!isDirty) {
            setSelectedProduct(next);
            return;
        }
        Modal.confirm({
            title: '当前车型有未保存的修改',
            content: '切换车型将丢弃未保存的参数修改，确认继续切换？',
            okText: '放弃修改并切换',
            okType: 'danger',
            cancelText: '取消',
            onOk: () => setSelectedProduct(next),
        });
    }, [isDirty, selectedProduct, setSelectedProduct]);

    /**
     * 参数值 / 参数分组就地修改。
     *
     * 参数名刻意不可写（`docs/plans/2026-10-19-参数名只读-design.md`）：它是跨车型
     * 比对、字段组取数、公告比对的键，在这里改名会在资产里造出同义重复字段。
     * 类型上就收窄到这两列，防止以后再被顺手放开。
     */
    const handleUpdateParam = useCallback((id: string, field: 'group' | 'value', value: string | number) => {
        const nowStr = new Date().toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        setPurifyParams((prev: VehicleParameter[]) => prev.map(p => p.id === id ? { ...p, [field]: value, updatedAt: nowStr, editedBy: 'manual' } : p));
        setIsDirty(true);
    }, []);

    const handleDeleteParam = useCallback((id: string) => {
        setPurifyParams((prev: VehicleParameter[]) => prev.filter(p => p.id !== id));
        setIsDirty(true);
    }, []);

    /** 视同更新：把参考车型的参数值/分组写入 ids 指定的行（参数名只读，不写 updatedAt） */
    const handleSyncParam = useCallback((ids: Set<string>, diffById: Map<string, RowDiff>) => {
        setPurifyParams((prev: VehicleParameter[]) => applySyncToParams(prev, ids, diffById));
        setIsDirty(true);
    }, []);

    // 单元格内联编辑：同时只有一个单元格处于编辑态（参数分组 / 参数值共用；参数名只读）
    const [editingCell, setEditingCell] = useState<{ id: string; field: 'group' | 'value' } | null>(null);
    const openCell = useCallback((id: string, field: 'group' | 'value') => setEditingCell({ id, field }), []);
    const closeCell = useCallback(() => setEditingCell(null), []);

    /** 新增行：参数名只能取自受控词表，不允许自由造名 */
    const [newParamName, setNewParamName] = useState('');
    const [addParamPopoverOpen, setAddParamPopoverOpen] = useState(false);

    const handleAddParam = () => {
        const name = newParamName.trim();
        if (!name) return;
        const nowStr = new Date().toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        const newParam: VehicleParameter = {
            id: `new-${Date.now()}`,
            group: '新增参数',
            name,
            value: '',
            productName: selectedProductName,
            updatedAt: nowStr,
            editedBy: 'manual',
        };
        setNewParamName('');
        setAddParamPopoverOpen(false);
        setPurifyParams(prev => [newParam, ...prev]);
        setIsDirty(true);
        if (filterGroup && filterGroup !== '新增参数') {
            message.info(`已新增「${name}」（当前按「${filterGroup}」筛选，清除筛选后可见）`);
        } else {
            message.success(`已新增参数「${name}」`);
        }
    };

    /** 新增行的候选名：只有受控词表。自由造名会造出同义重复字段 */
    const addParamNameOptions = useMemo(
        () => allStandardFields.map(name => ({ value: name, label: name })),
        [allStandardFields]
    );

    const handleSaveToAsset = async (fileName: string, options?: { returnToSource?: boolean; clearTask?: boolean }) => {
        if (!assetLibraryPath) return;
        if (!selectedProduct) return;
        
        setSaving(true);
        try {
            const targetJson = fileName.endsWith('.json') ? fileName : `${fileName}.json`;
            const targetExists = await checkAssetExists(assetLibraryPath, targetJson);
            const commitRes = await commitSingleAsset(assetLibraryPath, targetExists
                ? {
                    action: 'update',
                    liveFileName: targetJson,
                    productName: selectedProductName,
                    parameters: purifyParams,
                    source: 'data-purify',
                    note: '数据体检人工修复（改动字段已标人工精校保护）',
                }
                : {
                    action: 'create',
                    baseName: fileName.replace(/\.json$/i, ''),
                    productName: selectedProductName,
                    parameters: purifyParams,
                    source: 'data-purify',
                    note: '数据体检新建活体',
                },
            );
            if (!commitRes.ok) {
                throw new Error(commitRes.error || '提交保存失败');
            }
            const newFileNameJson = commitRes.fileName;
            message.success(targetExists ? `已更新活体：${newFileNameJson}（旧版已存版本历史）` : `已新增活体：${newFileNameJson}`);
            setIsDirty(false);

            // 同步更新 activeAssets 和 selectedProductNames
            // 如果是另存新文件，先移除旧文件
            if (currentAssetFileName && currentAssetFileName !== newFileNameJson) {
                removeActiveAsset(currentAssetFileName, selectedProductName);
            }
            // 始终注册新文件到 activeAssets（首次保存和重命名都需要）
            addActiveAsset(newFileNameJson, selectedProductName);
            // 同步更新当前选择的 instance key，使下游模块立即感知
            const newInstanceKey = buildVehicleInstanceKey('asset', newFileNameJson, selectedProductName);
            if (selectedProduct && !selectedProductNames.includes(newInstanceKey)) {
                setSelectedProduct(newInstanceKey);
            }

            // 立即加载资产数据到 assetFiles，不等 AssetDataSynchronizer 异步同步
            const loaded = await loadAssetFile(assetLibraryPath, newFileNameJson);
            if (loaded) {
                const existsInStore = assetFiles.some(f => f.fileName === newFileNameJson);
                setAssetFiles(existsInStore
                    ? assetFiles.map(f => f.fileName === newFileNameJson ? loaded : f)
                    : [...assetFiles, loaded]
                );
            }

            // bumpAssetVersion 移至 SaveAssetModal.performSave 中标签保存后触发
            // 更新状态
            if (fileName === selectedProductName || newFileNameJson === `${selectedProductName}.json`) {
                setIsExistingAsset(true);
            }
            if (options?.clearTask) {
                clearRepairContext();
            }
            if (options?.returnToSource && repairContext) {
                onReturnToSource?.(repairContext.sourceModule);
            }
        } catch (error) {
            message.error(formatErrorMessage('保存失败', error));
        } finally {
            setSaving(false);
        }
    };

    const handleQuickSave = async () => {
        const targetFileName = currentAssetFileName || selectedProductName;
        if (!targetFileName) return;
        await handleSaveToAsset(targetFileName);
    };

    const handleSaveAndReturn = async () => {
        const targetFileName = currentAssetFileName || selectedProductName;
        if (!targetFileName) return;
        await handleSaveToAsset(targetFileName, { returnToSource: true, clearTask: true });
    };

    const handleCancelRepair = () => {
        clearRepairContext();
        if (repairContext) {
            onReturnToSource?.(repairContext.sourceModule);
        }
    };

    /** 数据体检表的一行：VehicleParameter + 体检派生字段 */
type PurifyRow = VehicleParameter & {
    isNameStandard: boolean;
    nameFixes: string[];
    enums: string[];
    hasEnums: boolean;
    isEnumMismatch: boolean;
    /** 参考车型里对应该行的字段；null = 未设参考车型或两边都匹配不上 */
    reference: VehicleParameter | null;
    /** 与参考车型的差异；null = 非差异行 */
    diff: RowDiff | null;
};

// 为每一行计算异常状态和推荐
    // 性能优化：用 ref 缓存上次计算结果，仅当 purifyParams.name 或 enumLoaded 变化时重算 fuse
    const prevNameKeys = useRef('');
    const nameFixesCache = useRef<Map<string, string[]>>(new Map());
    const augmentedParams = useMemo(() => {
        const nameKey = `${enumVersion}#` + purifyParams.map(p => `${p.id}:${p.name}`).join('|');
        if (nameKey !== prevNameKeys.current) {
            prevNameKeys.current = nameKey;
            nameFixesCache.current = new Map();
            purifyParams.forEach(p => {
                if (!dictReady || isKnownAttributeName(p.name) || !p.name.trim()) {
                    nameFixesCache.current.set(p.id, []);
                    return;
                }
                const results = standardFieldsFuse.search(p.name);
                nameFixesCache.current.set(p.id, results.slice(0, 3).map(r => r.item.name));
            });
        }
        return purifyParams.map((p): PurifyRow => {
            const enums = enumLoaded && p.name ? getEnumValuesSync(p.name) : [];
            const hasEnums = enums.length > 0;
            const strValue = String(p.value || '').trim();
            const isEnumMismatch = hasEnums && strValue !== '' && !enums.some(e => String(e).toLowerCase() === strValue.toLowerCase());
            const reference = matchReference(p, referenceIndex);
            return {
                ...p,
                isNameStandard: !dictReady || isKnownAttributeName(p.name),
                nameFixes: nameFixesCache.current.get(p.id) || [],
                enums,
                hasEnums,
                isEnumMismatch,
                reference,
                diff: computeRowDiff(p, reference),
            };
        });
    }, [purifyParams, enumLoaded, enumVersion, dictReady, standardFieldsFuse, referenceIndex]);

    // 提取所有可用的分组用于下拉菜单
    const availableGroups = useMemo(() => {
        const groups = new Set<string>();
        purifyParams.forEach(p => {
            if (p.group) groups.add(p.group);
        });
        return Array.from(groups).sort();
    }, [purifyParams]);

    const deferredParamSearch = useDeferredValue(paramSearch);

    // 三级衍生：基于过滤状态对数据进行可见性过滤
    const filteredParams = useMemo(() => {
        const selectedFieldGroup = getFieldGroupsSync().find((group) => group.id === fieldGroupFilter);
        const fieldGroupSet = selectedFieldGroup ? new Set(selectedFieldGroup.fields) : null;
        const searchKeyword = deferredParamSearch.trim().toLowerCase();

        return augmentedParams.filter(p => {
            // 组过滤器优先
            if (filterGroup && p.group !== filterGroup) return false;
            if (fieldGroupSet && !fieldGroupSet.has(p.name)) return false;

            // 统一搜索：参数名 / 分组名 / 参数值
            if (searchKeyword) {
                const matchName = p.name.toLowerCase().includes(searchKeyword);
                const matchGroup = (p.group || '').toLowerCase().includes(searchKeyword);
                const matchValue = String(p.value ?? '').toLowerCase().includes(searchKeyword);
                if (!matchName && !matchGroup && !matchValue) return false;
            }
            
            // 快捷过滤器（仅保留「仅异常」与「仅看差异」，其他通过字段组下拉实现）
            if (quickFilter === 'anomaly') {
                return !p.isNameStandard || p.isEnumMismatch;
            }
            if (quickFilter === 'name') return !p.isNameStandard;
            if (quickFilter === 'value') return p.isEnumMismatch;
            if (quickFilter === 'diff') {
                return !!p.diff;
            }

            return true;
        });
    }, [augmentedParams, filterGroup, quickFilter, deferredParamSearch, fieldGroupFilter, fieldGroupsVersion]);

    // 差异行索引：供行内按钮与全量同步共用
    const diffById = useMemo(() => {
        const map = new Map<string, RowDiff>();
        augmentedParams.forEach(p => { if (p.diff) map.set(p.id, p.diff); });
        return map;
    }, [augmentedParams]);

    const diffFieldNames = useMemo(
        () => augmentedParams.filter(p => p.diff).map(p => p.name || '（未命名参数）'),
        [augmentedParams]
    );

    const fieldGroupOptions = useMemo(
        () => [{ value: 'all', label: '全部字段组' }, ...getFieldGroupsSync().map((group) => ({ value: group.id, label: group.name }))],
        [fieldGroupsVersion]
    );

    const displayedParams = useMemo(() => {
        if (!targetFieldName) return filteredParams;
        const targets = filteredParams.filter(param => param.name === targetFieldName);
        const others = filteredParams.filter(param => param.name !== targetFieldName);
        return [...targets, ...others];
    }, [filteredParams, targetFieldName]);

    const anomaly = useMemo(
        () => summarizePurifyAnomalies(augmentedParams, allStandardFields.length),
        [augmentedParams, allStandardFields.length]
    );
    const dictHint = buildDictHint(anomaly);
    // 词表覆盖不足时，逐行标橙等于整列标橙——信号失效。改为弱化标记（图标仍可点开看推荐），
    // 由顶部提示说明原因；主动筛「字段名不在词表」时恢复强调。
    const muteNameFlags = anomaly.lowCoverage && quickFilter !== 'name';
    // 修完最后一项后对应 chip 会消失：此时退出该筛选，避免停在一张空表上
    useEffect(() => {
        if ((quickFilter === 'name' && anomaly.nameCount === 0) || (quickFilter === 'value' && anomaly.valueCount === 0)) {
            setQuickFilter('none');
        }
    }, [quickFilter, anomaly.nameCount, anomaly.valueCount]);

    // 「重置筛选」：此前快速筛选只能进不能出（选中后唯一的退路是刷新页面）
    const filtersActive = hasPurifyFilters({
        quick: quickFilter,
        paramSearch,
        group: filterGroup,
        fieldGroup: fieldGroupFilter,
    });
    const resetFilters = useCallback(() => {
        setQuickFilter('none');
        setParamSearch('');
        setFilterGroup(undefined);
        setFieldGroupFilter('all');
    }, []);

    // columns memo：引用稳定（handler 均 useCallback 化），避免每次击键/过滤触发全表重渲染
    const columns = useMemo(() => [
        {
            title: '参数分组',
            dataIndex: 'group',
            key: 'group',
            width: 130,
            render: (text: string, record: PurifyRow) => {
                const isEditing = editingCell?.id === record.id && editingCell.field === 'group';
                if (isEditing) {
                    return (
                        <PurifyInlineInput
                            initialValue={text || ''}
                            placeholder="输入分组"
                            onCommit={next => handleUpdateParam(record.id, 'group', next)}
                            onClose={closeCell}
                        />
                    );
                }
                return (
                    <span
                        className={`cell-edit-text text-2 ${text ? '' : 'text-3'}`}
                        title={text || '点击输入分组'}
                        role="button"
                        tabIndex={0}
                        onClick={() => openCell(record.id, 'group')}
                        onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openCell(record.id, 'group');
                            }
                        }}
                    >
                        {text || '未分组'}
                    </span>
                );
            }
        },
        {
            title: '参数名',
            key: 'name',
            width: 190,
            render: (_: unknown, record: PurifyRow) => {
                const isNonStandard = !record.isNameStandard && !!record.name;
                // 参数名只读（`docs/plans/2026-10-19-参数名只读-design.md`）：它是跨车型比对、
                // 字段组取数、公告比对的键，本页只告警不就地改名。修正走源数据。
                const nameTitle = isNonStandard
                    ? `不在字段词表中。${record.nameFixes.length > 0 ? `可能是：${record.nameFixes.join('、')}` : ''}`
                    : record.name;
                return (
                    <div className="flex items-center gap-1 min-w-0">
                        <span
                            className={`cell-plain ${isNonStandard && !muteNameFlags ? 'text-warning-text' : 'text-1'}`}
                            title={nameTitle}
                        >
                            {record.name || <span className="text-3">（空）</span>}
                        </span>
                        {isNonStandard && (
                            <WarningOutlined
                                title="不在字段词表中"
                                className={`${muteNameFlags ? 'text-3' : 'text-warning'} text-[13px] flex-shrink-0`}
                            />
                        )}
                    </div>
                );
            }
        },

        {
            title: '参数值',
            key: 'value',
            render: (_: unknown, record: PurifyRow) => {
                const isManual = manualValueRows.has(record.id);
                const useSelect = record.hasEnums && !isManual;
                const isEditing = editingCell?.id === record.id && editingCell.field === 'value';
                const valueText = record.value ? String(record.value) : '';
                // 列表区设计语言 §7「一格一主控件、只读态是文本」：此前本列 26 行常驻
                // 26 个输入框/下拉，与左侧点开才编辑的分组、参数名两列不是一种语言。
                let main: React.ReactNode;
                if (isEditing && useSelect) {
                    main = (
                        <Select
                            autoFocus
                            defaultOpen
                            showSearch
                            allowClear
                            size="small"
                            style={{ flex: 1, minWidth: 0 }}
                            value={valueText || undefined}
                            onChange={val => { handleUpdateParam(record.id, 'value', val || ''); closeCell(); }}
                            onBlur={closeCell}
                            options={record.enums.map((e: string) => ({ value: e, label: e }))}
                            status={record.isEnumMismatch ? 'error' : ''}
                            placeholder="选择或查找标准值"
                            styles={{ popup: { root: { minWidth: 200 } } }}
                        />
                    );
                } else if (isEditing) {
                    main = (
                        <PurifyInlineInput
                            initialValue={String(record.value ?? '')}
                            placeholder="输入数值"
                            onCommit={next => handleUpdateParam(record.id, 'value', next)}
                            onClose={closeCell}
                        />
                    );
                } else {
                    main = (
                        <span
                            className={`cell-edit-text flex-1 min-w-0 ${
                                !valueText ? 'text-3' : record.isEnumMismatch ? 'text-danger-text' : 'text-1'
                            }`}
                            title={valueText || (useSelect ? '点击选择标准值' : '点击输入数值')}
                            role="button"
                            tabIndex={0}
                            onClick={() => openCell(record.id, 'value')}
                            onKeyDown={e => {
                                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCell(record.id, 'value'); }
                            }}
                        >
                            {valueText || (useSelect ? '选择标准值' : '输入数值')}
                        </span>
                    );
                }
                return (
                    <div className="flex items-center gap-1.5">
                        {main}
                        {/* 图标槽宽度恒定（每行固定 3 个），保证左侧控件逐行对齐 */}
                        <span className="flex items-center gap-0.5 flex-shrink-0 w-[24px] justify-center">
                            {record.isEnumMismatch && (
                                <Tooltip title={`「${record.value}」不在枚举词表内`}>
                                    <WarningOutlined className="text-danger" />
                                </Tooltip>
                            )}
                        </span>
                        <span className="flex items-center justify-center flex-shrink-0 w-[24px]">
                            {record.hasEnums && (
                                <Tooltip title={isManual ? '切换为标准选择' : '手动输入'}>
                                    <Button
                                        type="text"
                                        size="small"
                                        className="!w-[24px] !h-[24px] !min-w-0 !p-0"
                                        icon={isManual ? <ProfileOutlined /> : <EditOutlined />}
                                        onClick={() => {
                                            const next = new Set(manualValueRows);
                                            if (isManual) next.delete(record.id); else next.add(record.id);
                                            setManualValueRows(next);
                                        }}
                                    />
                                </Tooltip>
                            )}
                        </span>
                        <span className="flex items-center justify-center flex-shrink-0 w-[24px]">
                            {record.updatedAt && (
                                <Tooltip title={`已于 ${record.updatedAt} 手动更新`}>
                                    <InfoCircleOutlined className="text-3" />
                                </Tooltip>
                            )}
                        </span>
                    </div>
                );
            },
        },
        {
            title: '参考值',
            key: 'reference',
            width: 200,
            render: (_: unknown, record: PurifyRow) => {
                if (!record.reference) {
                    return <span className="cell-plain text-3">—</span>;
                }
                return (
                    <div className="flex items-center gap-1.5 min-w-0">
                        <span
                            className={`cell-plain ${record.diff ? 'text-brand font-medium' : 'text-2'}`}
                            title={String(record.reference.value) || '参考车型此字段为空'}
                        >
                            {String(record.reference.value) || <span className="text-3">（空）</span>}
                        </span>
                        <span className="flex items-center justify-center flex-shrink-0 w-[52px]">
                            {record.diff && (
                                <RowSyncButton
                                    diff={record.diff}
                                    onSync={() => handleSyncParam(new Set([record.id]), diffById)}
                                />
                            )}
                        </span>
                    </div>
                );
            },
        },
        {
            title: '操作',
            key: 'action',
            width: 64,
            fixed: 'right' as const,
            align: 'center' as const,
            render: (_: unknown, record: PurifyRow) => (
                <RowActions
                    actions={[{
                        key: 'delete',
                        label: '删除参数',
                        icon: <DeleteOutlined />,
                        danger: true,
                        confirm: '确定删除此参数？',
                        onClick: () => handleDeleteParam(record.id),
                    }]}
                />
            )
        }
    ], [handleUpdateParam, manualValueRows, handleDeleteParam, handleSyncParam, diffById, editingCell, openCell, closeCell, muteNameFlags]);

    return (
        <div className="h-full min-h-0 flex flex-col gap-3">
            {selectedProductNames.length === 0 && <SelectVehiclesHint onGoPool={onGoPool} />}
            {selectedProductState?.status === 'pending' && (
                <Alert
                    type="info"
                    showIcon
                    message="当前车型数据正在同步，完成后会自动加载到体检列表"
                />
            )}
            {repairContext && repairContext.productName === selectedProduct && (
                <div>
                    <Alert
                        type="info"
                        showIcon
                        message={`来自${repairContext.sourceLabel}的修复任务`}
                        description={
                            <div className="flex flex-wrap items-center gap-2 mt-2">
                                <span>正在修复：{selectedProductDisplayLabels.get(repairContext.productName)?.shortLabel || getVehicleProductName(repairContext.productName)}{repairContext.fieldName ? ` / ${repairContext.fieldName}` : ''}</span>
                                <Button size="small" type="primary" loading={saving} onClick={handleQuickSave}>
                                    保存并留在体检页
                                </Button>
                                <Button size="small" loading={saving} onClick={handleSaveAndReturn}>
                                    保存后返回来源页面
                                </Button>
                                <Button size="small" type="text" onClick={handleCancelRepair}>
                                    取消本次修复
                                </Button>
                            </div>
                        }
                    />
                </div>
            )}
            {dictHint && (
                <Alert type="info" showIcon closable message={dictHint} />
            )}
            {/* 列表页外壳统一走 ListToolbar 三段 + fill 自动表体滚动，消灭 calc(100vh - 360px) 魔法数 */}
            <ListToolbar
                className="flex-1 min-h-0"
                fill
                title="体检参数"
                count={{ shown: displayedParams.length, total: purifyParams.length }}
                subtitle={isDirty ? <span className="text-warning-text">有未保存修改</span> : undefined}
                actions={
                    <>
                        {effectiveReferenceProduct && (
                            <SyncAllButton
                                diffFieldNames={diffFieldNames}
                                onSyncAll={() => handleSyncParam(new Set(diffById.keys()), diffById)}
                            />
                        )}
                        {/* 新增参数收进轻量 Popover：既遵守「词表受控」，又避免 200px 下拉常驻顶栏导致折行 */}
                        {!dictReady && (
                            <span className="text-aux text-3 whitespace-nowrap">未配置字段词表</span>
                        )}
                        <Popover
                            trigger="click"
                            placement="bottomRight"
                            open={dictReady && addParamPopoverOpen}
                            onOpenChange={(open) => {
                                if (dictReady) setAddParamPopoverOpen(open);
                            }}
                            content={
                                <div className="w-[260px] flex flex-col gap-2">
                                    <div className="text-aux text-2">从字段词表选择要新增的参数</div>
                                    <Select
                                        size="small"
                                        className="w-full"
                                        showSearch
                                        value={newParamName || undefined}
                                        onChange={setNewParamName}
                                        options={addParamNameOptions}
                                        placeholder="搜索或选择标准参数名"
                                        optionFilterProp="label"
                                    />
                                    <div className="flex justify-end gap-1.5">
                                        <Button size="small" onClick={() => setAddParamPopoverOpen(false)}>取消</Button>
                                        <Button
                                            size="small"
                                            type="primary"
                                            disabled={!newParamName.trim()}
                                            onClick={handleAddParam}
                                        >
                                            确认新增
                                        </Button>
                                    </div>
                                </div>
                            }
                        >
                            <Button
                                icon={<PlusOutlined />}
                                disabled={!dictReady}
                            >
                                手动新增参数
                            </Button>
                        </Popover>
                        {/* 主保存 + 另存为合并为组合按钮：减少顶栏控件数，保留终点动作单一 primary */}
                        <Space.Compact>
                            <Button
                                type="primary"
                                danger={isExistingAsset}
                                data-hotkey="save"
                                icon={<SaveOutlined />}
                                loading={saving}
                                disabled={!selectedProduct || purifyParams.length === 0}
                                onClick={() => {
                                    if (!assetLibraryPath) {
                                        warnLibraryPathMissing('error');
                                        return;
                                    }
                                    if (isExistingAsset) {
                                        handleQuickSave();
                                    } else {
                                        setSaveModalVisible(true);
                                    }
                                }}
                            >
                                {isExistingAsset ? '覆盖原资产' : '保存至资产库'}
                            </Button>
                            <Dropdown
                                trigger={['click']}
                                disabled={!selectedProduct || purifyParams.length === 0 || saving}
                                menu={{
                                    items: [
                                        {
                                            key: 'save-as',
                                            icon: <SaveOutlined />,
                                            label: '单独保存（另存为）',
                                            onClick: () => {
                                                if (!assetLibraryPath) {
                                                    warnLibraryPathMissing('error');
                                                    return;
                                                }
                                                setSaveModalVisible(true);
                                            },
                                        },
                                    ],
                                }}
                            >
                                <Button
                                    type="primary"
                                    danger={isExistingAsset}
                                    aria-label="更多保存选项"
                                    icon={<DownOutlined />}
                                    disabled={!selectedProduct || purifyParams.length === 0 || saving}
                                />
                            </Dropdown>
                        </Space.Compact>
                    </>
                }
                filters={
                    <>
                        <FilterItem label="待体检车型">
                            <Select
                                style={{ width: 200 }}
                                value={selectedProduct}
                                onChange={handleSelectProduct}
                                options={selectedProductNames.map(name => ({
                                    value: name,
                                    label: selectedProductDisplayLabels.get(name)?.shortLabel || getVehicleProductName(name),
                                    title: selectedProductDisplayLabels.get(name)?.fullLabel || buildVehicleOptionLabel(name),
                                }))}
                                placeholder="请选择车型"
                                showSearch
                            />
                        </FilterItem>

                        <FilterItem label="参考车型">
                            <ReferenceProductSelect
                                value={referenceProduct || undefined}
                                onChange={val => setReferenceProduct(val || null)}
                                options={selectedProductNames.map(name => ({
                                    value: name,
                                    label: selectedProductDisplayLabels.get(name)?.shortLabel || getVehicleProductName(name),
                                    title: selectedProductDisplayLabels.get(name)?.fullLabel || buildVehicleOptionLabel(name),
                                    disabled: name === selectedProduct,
                                }))}
                            />
                        </FilterItem>

                        {/* 快捷筛选是筛选（改变可见行集合），归 ② 段；此前误放在 ③ 显示选项段，
                            与「分组」「字段组」混排，用户找不到它、也找不到退路。
                            清除筛选 = link 按钮，仅在有筛选时出现（列表区设计语言 §5.3）。 */}
                        <FilterItem label="快捷">
                            <FacetChips
                                clearable
                                options={[
                                    ...buildAnomalyChips(anomaly),
                                    ...(effectiveReferenceProduct
                                        ? [{
                                              value: 'diff',
                                              label: '仅看差异',
                                              count: diffFieldNames.length,
                                              disabled: diffFieldNames.length === 0 && quickFilter !== 'diff',
                                          }]
                                        : []),
                                ]}
                                value={quickFilter === 'none' ? '' : quickFilter}
                                onChange={v => setQuickFilter((v || 'none') as typeof quickFilter)}
                            />
                        </FilterItem>
                        {/* chip 现在能再点一次取消，但仍需要「一键回全量」的出口——
                            筛选分散在筛选行与显示选项行两处时，逐个点掉不现实。 */}
                        {filtersActive && (
                            <Button type="link" size="small" className="px-0" onClick={resetFilters}>
                                清除筛选
                            </Button>
                        )}
                        <span className="ml-auto" />
                        <SearchInput
                            width="md"
                            placeholder="搜索参数名、分组或参数值"
                            value={paramSearch}
                            onChange={setParamSearch}
                        />
                    </>
                }
                display={
                    /* ③ 显示选项：分组/字段组只改「呈现什么」，按 §4.1 归属此段。
                       快捷筛选**是筛选**（改变可见行集合），此前误放在本段；已移回
                       筛选行——§4.1 的原话是「② 改数据集合，③ 只改呈现方式」。 */
                    <>
                        <FilterItem label="分组">
                            <Select
                                style={{ width: 160 }}
                                value={filterGroup}
                                onChange={setFilterGroup}
                                options={availableGroups.map(g => ({ value: g, label: g }))}
                                placeholder="所有分组"
                                allowClear
                                showSearch
                            />
                        </FilterItem>
                        <FilterItem label="字段组">
                            <Select
                                style={{ width: 160 }}
                                value={fieldGroupFilter}
                                onChange={setFieldGroupFilter}
                                options={fieldGroupOptions}
                            />
                        </FilterItem>
                    </>
                }
                padded={false}
            >
                {purifyParams.length > 0 && displayedParams.length === 0 && filtersActive ? (
                    <GuideEmpty
                        title="没有匹配的体检参数"
                        description="试试调整搜索词或清除筛选条件"
                        action={<Button onClick={resetFilters}>清除筛选</Button>}
                    />
                ) : (
                    <DataTable
                        fill
                        columns={columns}
                        dataSource={displayedParams}
                        rowKey="id"
                        resetPageKey={`${quickFilter}|${filterGroup ?? ''}|${fieldGroupFilter}|${deferredParamSearch}`}
                        rowClassName={(record: PurifyRow) => targetFieldName && record.name === targetFieldName ? 'bg-brand-weak' : ''}
                    />
                )}
            </ListToolbar>

            <SaveAssetModal 
                visible={saveModalVisible}
                onClose={() => setSaveModalVisible(false)}
                onSave={handleSaveToAsset}
                onSaved={bumpAssetVersion}
                defaultName={`${selectedProductName || '未知车型'}_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`}
                parameters={purifyParams}
            />
        </div>
    );
};

export default DataPurifyView;
