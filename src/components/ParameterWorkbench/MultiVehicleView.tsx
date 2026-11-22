import React, { useState, useMemo, useEffect } from 'react';
import { Input, Button, message, Empty, Upload, Select, Alert, Tag } from 'antd';
import { DownloadOutlined, ClearOutlined, UploadOutlined } from '@ant-design/icons';
import { getFieldGroupsSync } from '../../utils/fieldLists';
import { useVehicleStore } from '../../store/vehicleStore';
import { useShallow } from 'zustand/react/shallow';
import { findBestMatch } from '../../utils/matchingEngine';
import type { MatchResult } from '../../utils/matchingEngine';
import ProductSourceSelector from './ProductSourceSelector';
import * as XLSX from 'xlsx';
import { readFirstSheetRowsAsync } from '../../utils/excelParserAsync';
import { downloadCsv } from '../../utils/downloadCsv';
import { buildRepairContext, getAssetBackedSourceFile } from './quickRepair';
import RepairableValue from '../common/RepairableValue';
import DataTable from '../common/DataTable';
import ListToolbar from '../common/ListToolbar';
import CollapsibleContextBar from '../common/CollapsibleContextBar';
import ExportActionButton from '../common/ExportActionButton';
import SearchInput from '../common/SearchInput';
import GuideEmpty from '../common/GuideEmpty';
import ColumnTitle from '../common/ColumnTitle';
import { getVehicleSelectionStates } from '../../utils/vehicleSelectionState';
import { getVehicleProductName } from '../../utils/vehicleInstance';


const { TextArea } = Input;


interface OrganizedRow {
    key: string;
    targetField: string;
    /** 每个车型的匹配结果（包含 matchType 和 alternatives） */
    _matches: Map<string, MatchResult>;
    [productName: string]: string | number | undefined | Map<string, MatchResult>;
}

interface MultiVehicleViewProps {
    onGoRepair?: () => void;
}

const MultiVehicleView: React.FC<MultiVehicleViewProps> = ({ onGoRepair }) => {
    const { 
        uploadedFiles, 
        assetFiles,
        multiVehicleFields: targetFields,
        setMultiVehicleFields: setTargetFields,
        activeAssets,
        localSelection,
        setLocalSelection,
        setPurifyProduct,
        setRepairContext,
        fieldGroupsVersion,
    } = useVehicleStore(useShallow(state => ({
        uploadedFiles: state.uploadedFiles,
        assetFiles: state.assetFiles,
        multiVehicleFields: state.multiVehicleFields,
        setMultiVehicleFields: state.setMultiVehicleFields,
        activeAssets: state.activeAssets,
        localSelection: state.currentMultiVehicleProducts,
        setLocalSelection: state.setMultiVehicleProducts,
        setPurifyProduct: state.setPurifyProduct,
        setRepairContext: state.setRepairContext,
        fieldGroupsVersion: state.fieldGroupsVersion,
    })));
    const { selectedProductNames: globalSelection } = useVehicleStore(useShallow(state => ({
        selectedProductNames: state.selectedProductNames,
    })));
    // 自动清理：已在主工作区中移除的车型，同步踢出本模块选择
    useEffect(() => {
        const valid = localSelection.filter((name: string) => globalSelection.includes(name));
        if (valid.length !== localSelection.length) {
            setLocalSelection(valid);
        }
    }, [globalSelection, localSelection, setLocalSelection]);

    const [organizedData, setOrganizedData] = useState<OrganizedRow[]>([]);
    const [isCalculating, setIsCalculating] = useState(false);
    const [selectedFieldGroupId, setSelectedFieldGroupId] = useState<string | undefined>(undefined);
    const [multiSearch, setMultiSearch] = useState('');
    const selectionStates = useMemo(
        () => getVehicleSelectionStates(uploadedFiles, localSelection, assetFiles, activeAssets),
        [uploadedFiles, localSelection, assetFiles, activeAssets]
    );
    const pendingSelectionCount = useMemo(
        () => Array.from(selectionStates.values()).filter((state) => state.status === 'pending').length,
        [selectionStates]
    );
    const assetSourceByProduct = useMemo(() => {
        const map = new Map<string, string>();
        localSelection.forEach(productName => {
            const sourceFile = getAssetBackedSourceFile(assetFiles, productName);
            if (sourceFile) map.set(productName, sourceFile);
        });
        return map;
    }, [assetFiles, localSelection]);

    // Prepare Vehicle Data Cache
    const selectedVehicles = useMemo(() => {
        const vehicles: {
            name: string;
            params: Map<string, string | number>;
            candidates: { id: string; group: string; name: string; value: string | number }[];
        }[] = [];
        
        localSelection.forEach(productName => {
            const selectionState = selectionStates.get(productName);
            const data = selectionState?.data || [];
            if (selectionState?.status === 'ready' && data.length > 0) {
                const productParams = new Map<string, string | number>();
                data.forEach(p => productParams.set(p.name, p.value));
                const candidates = Array.from(productParams.entries()).map(([k, v]) => ({
                    id: k,
                    group: 'default',
                    name: k,
                    value: v
                }));
                vehicles.push({ name: productName, params: productParams, candidates });
            }
        });
        
        return vehicles;
    }, [localSelection, selectionStates]);

    // UX: Debounce triggering automatically
    useEffect(() => {
        if (selectedVehicles.length === 0 || !targetFields.trim()) {
            if (organizedData.length > 0) setOrganizedData([]);
            return;
        }

        const fields = targetFields
            .split(/\n+/)
            .flatMap(line => {
                const trimmed = line.trim();
                if (!trimmed) return [];
                // 如果行内有括号包裹的逗号（如 "交流充电时间（常温,SOC:20%-100%）"），
                // 则整行作为一个字段，不按逗号拆分
                if (/[（(][^)）]*[,，][^)）]*[）)]/.test(trimmed)) {
                    return [trimmed];
                }
                // 否则按逗号拆分（兼容旧版逗号分隔输入）
                return trimmed.split(/[,，]+/).map(s => s.trim()).filter(Boolean);
            })
            .filter(Boolean);
        
        if (fields.length === 0) {
            if (organizedData.length > 0) setOrganizedData([]);
            setIsCalculating(false);
            return;
        }

        setIsCalculating(true);
        const timer = setTimeout(() => {
            try {
                const results: OrganizedRow[] = fields.map((targetField, idx) => {
                    const row: OrganizedRow = {
                        key: `${idx}`,
                        targetField,
                        _matches: new Map(),
                    };

                    for (const vehicle of selectedVehicles) {
                         const matchResult = findBestMatch(targetField, vehicle.candidates, 0.3);
                         row._matches.set(vehicle.name, matchResult);

                         // 精确/别名匹配：自动填入值
                         // 模糊匹配：不自动填入，由用户在下拉框中手动选择
                         if (matchResult.matchType === 'exact' ||
                             matchResult.matchType === 'normalized' ||
                             matchResult.matchType === 'alias') {
                             row[vehicle.name] = matchResult.matchedParam?.value;
                         } else {
                             row[vehicle.name] = undefined;
                         }
                    }
                    return row;
                });

                setOrganizedData(results);
            } catch (err) {
                console.error('Organization error:', err);
            } finally {
                setIsCalculating(false);
            }
        }, 500);

        return () => clearTimeout(timer);
    }, [targetFields, selectedVehicles]);

    const handleDownload = async () => {
        if (organizedData.length === 0) return;

        // Headers: 字段名, Car1, Car2...
        const headers = ['字段名', ...selectedVehicles.map(v => getVehicleProductName(v.name))];
        const rows = organizedData.map(row => {
            return [
                row.targetField,
                ...selectedVehicles.map(v => {
                    const val = row[v.name];
                    // 如果是用户手动选择的（string/number），直接返回
                    if (val !== undefined && val !== null) return val;
                    // 否则尝试从精确匹配结果中获取
                    const mr = row._matches?.get(v.name);
                    if (mr && mr.matchType !== 'fuzzy' && mr.matchType !== 'none' && mr.matchedParam) {
                        return mr.matchedParam.value;
                    }
                    return '';
                })
            ];
        });

        const data = [headers, ...rows];
        const ws = XLSX.utils.aoa_to_sheet(data);
        const csvOutput = XLSX.utils.sheet_to_csv(ws);
        
        await downloadCsv(csvOutput, '多车型参数整理.csv');
    };

    const fieldGroupOptions = useMemo(
        () => getFieldGroupsSync().map((group) => ({ value: group.id, label: group.name })),
        [fieldGroupsVersion]
    );

    const handleApplyFieldGroup = (groupId?: string) => {
        if (!groupId) {
            setSelectedFieldGroupId(undefined);
            return;
        }
        const group = getFieldGroupsSync().find((item) => item.id === groupId);
        if (!group) return;
        setSelectedFieldGroupId(groupId);
        setTargetFields(group.fields.join('\n'));
        message.success(`已导入字段组：${group.name}（${group.fields.length} 项）`);
    };

    const deferredMultiSearch = React.useDeferredValue(multiSearch);

    // 搜索结果过滤
    const filteredData = useMemo(() => {
        if (!deferredMultiSearch.trim()) return organizedData;
        const q = deferredMultiSearch.trim().toLowerCase();
        return organizedData.filter(row => {
            if (row.targetField.toLowerCase().includes(q)) return true;
            for (const v of localSelection) {
                const val = String(row[v] ?? '').toLowerCase();
                if (val.includes(q)) return true;
            }
            return false;
        });
    }, [organizedData, deferredMultiSearch, localSelection]);

    // Table Columns（useMemo 稳定引用，避免输入搜索词/需求框每敲一字重建整表列定义）
    const columns = useMemo(() => [
        {
            title: '目标字段',
            dataIndex: 'targetField',
            key: 'targetField',
            fixed: 'left' as const,
            width: 150,
            ellipsis: true,
            render: (text: string) => <span className="text-1">{text}</span>
        },
        ...selectedVehicles.map(v => ({
            title: <ColumnTitle>{getVehicleProductName(v.name)}</ColumnTitle>,
            dataIndex: v.name,
            key: v.name,
            width: 220,
            ellipsis: true,
            render: (text: string | number | undefined, record: OrganizedRow) => {
                const matchResult = record._matches?.get(v.name);
                const sourceFileName = assetSourceByProduct.get(v.name);

                // 模糊匹配 → 下拉选择框，不自动填入；按值去重避免多个候选同值（如「是」/「0」）引起 React key 冲突
                if (matchResult?.matchType === 'fuzzy') {
                    const fuzzyOptions: { value: string; label: string }[] = [];
                    const seenValues = new Set<string>();
                    const pushOpt = (val: string, label: string) => {
                        if (seenValues.has(val)) return;
                        seenValues.add(val);
                        fuzzyOptions.push({ value: val, label });
                    };
                    if (matchResult.matchedParam) {
                        pushOpt(
                            String(matchResult.matchedParam.value),
                            `⭐ ${matchResult.matchedParam.name} = ${matchResult.matchedParam.value}`,
                        );
                    }
                    (matchResult.alternatives || []).forEach(alt => {
                        pushOpt(String(alt.value), `${alt.name} = ${alt.value}`);
                    });
                    return (
                        <Select
                            size="small"
                            style={{ width: '100%' }}
                            placeholder="请选择匹配字段…"
                            allowClear
                            value={text !== undefined ? String(text) : undefined}
                            onChange={val => {
                                setOrganizedData(prev =>
                                    prev.map(row =>
                                        row.key === record.key
                                            ? { ...row, [v.name]: val || undefined }
                                            : row
                                    )
                                );
                            }}
                            options={fuzzyOptions.length > 0 ? fuzzyOptions : undefined}
                            notFoundContent="无相似字段"
                        />
                    );
                }

                // 命中 → 值本身。精确命中是常态，不再给每格挂绿色「精确」标签（整列涂满 = 颜色成了填充，§9）；
                // 别名命中是分类信息，用中性 Tag 提示「值来自别名字段」。空串走下方「—」分支
                if (matchResult && matchResult.matchType !== 'none' && text !== undefined && text !== '') {
                    return matchResult.matchType === 'alias' ? (
                        <span className="flex items-center gap-1.5 min-w-0">
                            <Tag className="m-0">别名</Tag>
                            <span className="truncate" title={String(text)}>{text}</span>
                        </span>
                    ) : (
                        <span title={String(text)}>{text}</span>
                    );
                }

                // 无匹配
                if (!text) {
                    return sourceFileName ? (
                        <RepairableValue
                            value={<span className="text-3">—</span>}
                            repairable={true}
                            hint="点击修复源数据"
                            onRepair={() => {
                                setRepairContext(buildRepairContext('multi_vehicle', v.name, sourceFileName, 'empty', record.targetField));
                                setPurifyProduct(v.name);
                                onGoRepair?.();
                            }}
                        />
                    ) : <span className="text-3">—</span>;
                }
                return text;
            }
        }))
    ], [selectedVehicles, assetSourceByProduct, setRepairContext, setPurifyProduct, onGoRepair]);

    const fieldItemCount = useMemo(
        () => targetFields.split(/[\n,，、;；]+/).map(s => s.trim()).filter(Boolean).length,
        [targetFields],
    );
    const multiConfigSummary = `已选 ${localSelection.length} 款车型 · ${fieldItemCount > 0 ? `目标字段 ${fieldItemCount} 项` : '未填目标字段'}`;

    return (
        <div className="flex flex-col gap-3 flex-1 min-h-0">
            {pendingSelectionCount > 0 && (
                <Alert
                    type="info"
                    showIcon
                    message={`正在同步 ${pendingSelectionCount} 款待整理车型数据，完成后会自动参与整理`}
                />
            )}

            {/* 统一左选车、右输字段顺序，与单车填报 / 多车取数保持一致 */}
            <CollapsibleContextBar
                storageKey="multi-vehicle"
                title="整理配置"
                summary={multiConfigSummary}
                extra={
                    <Button size="small" icon={<ClearOutlined />} onClick={() => { setOrganizedData([]); setTargetFields(''); }}>
                        清空内容
                    </Button>
                }
            >
                <div className="grid grid-cols-1 lg:grid-cols-[minmax(220px,1fr)_minmax(0,2fr)] gap-4 items-start">
                    <div className="min-w-0">
                        <div className="mb-2 text-body font-medium text-1">
                            1. 待整理车型 <span className="text-3 text-aux font-normal tabular-nums">{localSelection.length}</span>
                        </div>
                        <ProductSourceSelector
                            value={localSelection}
                            onChange={names => setLocalSelection(Array.isArray(names) ? names : names ? [names] : [])}
                            placeholder="选择要整理的车型"
                        />
                    </div>
                    <div className="min-w-0">
                        <div className="mb-2 text-body font-medium text-1 flex flex-wrap items-center gap-2">
                            <span>2. 目标字段列表（支持逗号、换行分隔）</span>
                            <a
                                className="text-aux font-normal text-brand"
                                onClick={() => setTargetFields("整备质量, 最高车速, 轴距, 外形尺寸长, 发动机型号")}
                            >
                                填入示例
                            </a>
                            <Select
                                size="small"
                                value={selectedFieldGroupId}
                                onChange={handleApplyFieldGroup}
                                options={fieldGroupOptions}
                                placeholder="字段配置组"
                                allowClear
                                className="min-w-[160px]"
                            />
                            <Upload
                                accept=".xlsx,.xls,.csv"
                                showUploadList={false}
                                beforeUpload={async (file) => {
                                    try {
                                        const buffer = await file.arrayBuffer();
                                        const { rows } = await readFirstSheetRowsAsync(buffer);
                                        if (rows.length < 2) { message.error('文件为空'); return false; }
                                        const headers = rows[0];
                                        let nameIdx = headers.findIndex(h => h && typeof h === 'string' &&
                                            (h.includes('名称') || h.includes('参数') || h.includes('字段') || h.includes('项目')));
                                        if (nameIdx === -1) nameIdx = 0;
                                        const fields = rows.slice(1).map(r => r[nameIdx] ? String(r[nameIdx]).trim() : '').filter(Boolean);
                                        if (fields.length === 0) { message.error('未提取到字段名'); return false; }
                                        setTargetFields(fields.join('\n'));
                                        message.success(`已导入 ${fields.length} 个目标字段`);
                                    } catch (err) { message.error(`导入失败: ${(err as Error).message}`); }
                                    return false;
                                }}
                            >
                                <a className="text-aux font-normal text-brand"><UploadOutlined /> 从文件导入</a>
                            </Upload>
                        </div>
                        <TextArea
                            rows={3}
                            value={targetFields}
                            onChange={e => setTargetFields(e.target.value)}
                            placeholder="例如：整备质量, 最高车速, 轴距..."
                        />
                    </div>
                </div>
            </CollapsibleContextBar>

            {/* 结果区走列表外壳：fill 自动表体滚动，消灭 calc(100vh - 460px) 魔法数 */}
            <ListToolbar
                className="flex-1 min-h-0"
                fill
                padded={false}
                title="整理结果"
                count={organizedData.length > 0 ? { shown: filteredData.length, total: organizedData.length } : undefined}
                actions={
                    <ExportActionButton
                        disabled={isCalculating || organizedData.length === 0}
                        items={[
                            { key: 'csv', icon: <DownloadOutlined />, label: '导出 CSV', onClick: handleDownload },
                        ]}
                    />
                }
                filters={
                    organizedData.length > 0 ? (
                        <>
                            {multiSearch.trim() !== '' && (
                                <Button type="link" size="small" className="px-0" onClick={() => setMultiSearch('')}>
                                    清除筛选
                                </Button>
                            )}
                            <span className="ml-auto" />
                            <SearchInput
                                width="sm"
                                placeholder="搜索参数名或值"
                                value={multiSearch}
                                onChange={setMultiSearch}
                            />
                        </>
                    ) : undefined
                }
            >
                {organizedData.length > 0 || isCalculating ? (
                    filteredData.length === 0 && !isCalculating && multiSearch.trim() !== '' ? (
                        <GuideEmpty
                            title="没有匹配的参数"
                            description="试试调整搜索词或清除筛选条件"
                            action={<Button onClick={() => setMultiSearch('')}>清除筛选</Button>}
                        />
                    ) : (
                        <DataTable
                            fill
                            loading={isCalculating}
                            columns={columns}
                            dataSource={filteredData}
                            rowKey="key"
                            className="custom-organized-table"
                            resetPageKey={multiSearch}
                            locale={{
                                emptyText: isCalculating ? <div style={{ height: 100 }} /> : <Empty description="暂无整理结果" />,
                            }}
                        />
                    )
                ) : (
                    <GuideEmpty title="暂无整理结果" description="填写目标字段并选择车型后自动整理" />
                )}
            </ListToolbar>
        </div>
    );
};

export default MultiVehicleView;
