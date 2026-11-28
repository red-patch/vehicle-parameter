import React, { useEffect, useMemo, useState } from 'react';
import { Button, Input, message, Segmented, Alert, Upload, Select } from 'antd';
import { ClearOutlined, UploadOutlined } from '@ant-design/icons';
import SelectVehiclesHint from '../common/SelectVehiclesHint';
import CollapsibleContextBar from '../common/CollapsibleContextBar';
import { getVehicleProductName } from '../../utils/vehicleInstance';
import { getFieldGroupsSync, getExportFormatsSync, type ExportFormat, type FieldGroupConfigItem } from '../../utils/fieldLists';
import { readFirstSheetRowsAsync } from '../../utils/excelParserAsync';
import { useVehicleStore } from '../../store/vehicleStore';
import { useShallow } from 'zustand/react/shallow';
import ProductSourceSelector from './ProductSourceSelector';
import { findMatches } from '../../utils/matcher';
import { getProductData } from '../../store/vehicleSelectors';
import MatchResultTable from '../SmartFiller/MatchResultTable';
import BidPullView from './BidPullView';
import MultiVehicleView from './MultiVehicleView';
import { getVehicleSelectionState } from '../../utils/vehicleSelectionState';


const { TextArea } = Input;

interface SmartFillViewProps {
    onGoRepair?: () => void;
    /** 跳到「车型资产」选车（前置提示里的直达按钮） */
    onGoPool?: () => void;
}

const SmartFillView: React.FC<SmartFillViewProps> = ({ onGoRepair, onGoPool }) => {
    const { 
        uploadedFiles, 
        setMatchResults, 
        matchResults, 
        selectedProductNames,
        smartFillRequirements: requirementsText,
        setSmartFillRequirements: setRequirementsText,
        referenceProduct,
        setReferenceProduct,
        assetFiles,
        activeAssets,
        fieldGroupsVersion,
        smartFillMode,
        setSmartFillMode,
        manualByProduct,
    } = useVehicleStore(useShallow(state => ({
        uploadedFiles: state.uploadedFiles,
        setMatchResults: state.setMatchResults,
        matchResults: state.matchResults,
        selectedProductNames: state.selectedProductNames,
        smartFillRequirements: state.smartFillRequirements,
        setSmartFillRequirements: state.setSmartFillRequirements,
        referenceProduct: state.currentSmartFillProduct,
        setReferenceProduct: state.setSmartFillProduct,
        assetFiles: state.assetFiles,
        activeAssets: state.activeAssets,
        fieldGroupsVersion: state.fieldGroupsVersion,
        smartFillMode: state.smartFillMode,
        setSmartFillMode: state.setSmartFillMode,
        manualByProduct: state.smartFillManualByProduct,
    })));
    // 自动清理：已在主工作区中移除的车型，同步清除本模块参考车型
    useEffect(() => {
        if (referenceProduct && !selectedProductNames.includes(referenceProduct)) {
            setReferenceProduct(null);
        }
    }, [selectedProductNames, referenceProduct, setReferenceProduct]);

    const [selectedFieldGroupId, setSelectedFieldGroupId] = useState<string | undefined>(undefined);
    const referenceProductState = useMemo(
        () => referenceProduct ? getVehicleSelectionState(uploadedFiles, referenceProduct, assetFiles, activeAssets) : null,
        [uploadedFiles, referenceProduct, assetFiles, activeAssets]
    );

    // getProductOptions is no longer needed here locally

    // 默认填充：当本模块尚未选择参考车型时，自动选中第一个
    useEffect(() => {
        if (!referenceProduct && selectedProductNames.length > 0) {
            setReferenceProduct(selectedProductNames[0]);
        }
    }, [selectedProductNames]);

    // 当全局选择变化时，重置参考车型
    useEffect(() => {
        if (referenceProduct && !selectedProductNames.includes(referenceProduct)) {
            setReferenceProduct(null);
        }
    }, [selectedProductNames, referenceProduct]);

    // 3. UX 提升: 输入即触发 (Debounce) —— 不依赖 matchResults.length，避免首次匹配 0→N 后 500ms 二次重跑覆写刚改的手动值
    useEffect(() => {
        if (!referenceProduct || !requirementsText.trim()) {
            if (useVehicleStore.getState().matchResults.length > 0) setMatchResults([]);
            return;
        }
        if (referenceProductState?.status !== 'ready') {
            if (useVehicleStore.getState().matchResults.length > 0) setMatchResults([]);
            return;
        }

        const timer = setTimeout(() => {
            const library = referenceProductState.data;
            if (library.length === 0) {
                setMatchResults([]);
                return;
            }

            const requirements = requirementsText
                .split('\n')
                .map(line => line.trim())
                .filter(line => line.length > 0);

            const results = findMatches(requirements, library);
            setMatchResults(results);
        }, 500);

        return () => clearTimeout(timer);
    }, [referenceProduct, requirementsText, referenceProductState, setMatchResults]);

    const handleClear = () => {
        setRequirementsText('');
        setMatchResults([]);
    };

    // 导出格式下拉：选格式 → 自动切到它绑定的字段组（格式不存字段）
    const [selectedFormatId, setSelectedFormatId] = useState<string | null>(null);
    const exportFormats = useMemo<ExportFormat[]>(
        () => getExportFormatsSync(),
        [fieldGroupsVersion],
    );
    const selectedFormat = exportFormats.find(f => f.id === selectedFormatId) ?? null;
    const activeGroup = useMemo<FieldGroupConfigItem | null>(
        () => getFieldGroupsSync().find(group => group.id === selectedFieldGroupId) ?? null,
        [selectedFieldGroupId, fieldGroupsVersion],
    );

    const handleApplyFormat = (formatId: string | null) => {
        setSelectedFormatId(formatId);
        const format = exportFormats.find(f => f.id === formatId);
        if (!format) return;
        const group = getFieldGroupsSync().find(g => g.id === format.fieldGroupId);
        if (!group) { message.warning('该格式引用的字段组已不存在，请到「字段与词表」修正'); return; }
        setSelectedFieldGroupId(group.id);
        setRequirementsText(group.fields.join('\n'));
        message.success(`已套用「${format.name}」：${group.fields.length} 个字段`);
    };

    const fieldGroupOptions = useMemo(
        () => getFieldGroupsSync().map((group) => ({ value: group.id, label: group.name })),
        [fieldGroupsVersion]
    );

    const handleApplyFieldGroup = (groupId?: string) => {
        if (!groupId) {
            setSelectedFieldGroupId(undefined);
            setSelectedFormatId(null);
            return;
        }
        const group = getFieldGroupsSync().find((item) => item.id === groupId);
        if (!group) return;
        setSelectedFieldGroupId(groupId);
        setRequirementsText(group.fields.join('\n'));
        message.success(`已导入字段组：${group.name}（${group.fields.length} 项）`);
    };

    const readProductManualValues = React.useCallback(
        (product: string) => manualByProduct[product] ?? {},
        [manualByProduct],
    );
    const readProductLibrary = React.useCallback(
        (product: string) => getProductData(uploadedFiles, product, assetFiles),
        [uploadedFiles, assetFiles],
    );

    const requirementLineCount = useMemo(
        () => requirementsText.split('\n').map(l => l.trim()).filter(Boolean).length,
        [requirementsText],
    );

    const singleConfigSummary = useMemo(() => {
        const parts: string[] = [];
        parts.push(referenceProduct ? `参考车：${getVehicleProductName(referenceProduct)}` : '未选参考车');
        parts.push(requirementLineCount > 0 ? `需求 ${requirementLineCount} 项` : '未填需求');
        if (activeGroup) parts.push(`字段组：${activeGroup.name}`);
        return parts.join(' · ');
    }, [referenceProduct, requirementLineCount, activeGroup]);

    return (
        <div className="flex flex-col gap-3 h-full min-h-0">
            <div className="flex justify-between items-center gap-3 shrink-0">
                <Segmented
                    value={smartFillMode}
                    onChange={(value) => setSmartFillMode(value as 'single' | 'bidPull' | 'freeMulti')}
                    options={[
                        { label: '单车填报', value: 'single' },
                        { label: '多车取数（字段关联）', value: 'bidPull' },
                        { label: '自由多车整理', value: 'freeMulti' },
                    ]}
                />
            </div>
            {smartFillMode === 'bidPull' ? (
                <BidPullView onGoRepair={onGoRepair} />
            ) : smartFillMode === 'freeMulti' ? (
                <MultiVehicleView onGoRepair={onGoRepair} />
            ) : (
            <>
            {/* 提示信息 */}
            {selectedProductNames.length === 0 && (
                <SelectVehiclesHint onGoPool={onGoPool} />
            )}
            {referenceProductState?.status === 'pending' && (
                <Alert
                    message="参考车型数据正在同步，完成后会自动开始匹配"
                    type="info"
                    showIcon
                />
            )}

            <CollapsibleContextBar
                storageKey="smart-fill-single"
                title="填报配置"
                summary={singleConfigSummary}
                extra={
                    <Button size="small" icon={<ClearOutlined />} onClick={handleClear}>
                        清空内容
                    </Button>
                }
            >
                <div className="grid grid-cols-1 lg:grid-cols-[minmax(220px,1fr)_minmax(0,2fr)] gap-4 items-start">
                    <div className="min-w-0">
                        <div className="mb-2 text-body font-medium text-1">1. 参考车型（数据来源）</div>
                        <ProductSourceSelector 
                            mode="single"
                            value={referenceProduct}
                            onChange={v => setReferenceProduct((Array.isArray(v) ? v[0] : v) ?? null)}
                            placeholder={selectedProductNames.length > 0 ? '选择参考车型' : '暂无可选车型'}
                            showTags={false}
                        />
                    </div>
                    <div className="min-w-0">
                        <div className="mb-2 text-body font-medium text-1 flex flex-wrap items-center gap-2">
                            <span>2. 需求参数列表（每行一个）</span>
                            <a
                                className="text-aux font-normal text-brand"
                                onClick={() => setRequirementsText("整备质量\n最高车速\n轴距\n外形尺寸长\n外形尺寸宽\n外形尺寸高\n轮胎规格\n发动机型号")}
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
                            <Select
                                size="small"
                                value={selectedFormatId ?? undefined}
                                onChange={handleApplyFormat}
                                options={exportFormats.map(f => ({ value: f.id, label: f.name }))}
                                placeholder={exportFormats.length ? '导出格式' : '未配置导出格式'}
                                allowClear
                                className="min-w-[140px]"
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
                                        setRequirementsText(fields.join('\n'));
                                        message.success(`已导入 ${fields.length} 个字段`);
                                    } catch (err) { message.error(`导入失败: ${(err as Error).message}`); }
                                    return false;
                                }}
                            >
                                <a className="text-aux font-normal text-brand"><UploadOutlined /> 从文件导入</a>
                            </Upload>
                        </div>
                        <TextArea 
                            rows={3} 
                            value={requirementsText}
                            onChange={e => setRequirementsText(e.target.value)}
                            placeholder="粘贴参数名列表，例如：&#10;整备质量&#10;最高车速&#10;..." 
                        />
                    </div>
                </div>
            </CollapsibleContextBar>

            <div className="flex-1 min-h-0 flex flex-col">
                {matchResults.length > 0 && (
                    <MatchResultTable
                        productName={referenceProduct}
                        onGoRepair={onGoRepair}
                        fieldGroup={activeGroup}
                        exportFormat={selectedFormat}
                        candidateProducts={selectedProductNames}
                        readProductManualValues={readProductManualValues}
                        readProductLibrary={readProductLibrary}
                    />
                )}
            </div>
            </>
            )}
        </div>
    );
};

export default SmartFillView;
