// ============================================================================
// 整车 BOM · Excel 智能导入向导弹窗
// - 支持 .xlsx / .xls 多 Sheet 自动角色识别（BOM 明细 / 目标价 / 价格沟通）
// - 支持含税/不含税来源口径切换、目标价表自动补全、预览表格与告警提示
// - 支持导入为当前项目新轮次，或创建全新 BOM 项目
// ============================================================================

import React, { useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Modal,
  Radio,
  Select,
  Tag,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { FileExcelOutlined, UploadOutlined } from '@ant-design/icons';
import DataTable from '../common/DataTable';
import { compactPagination, MODAL_TABLE_SCROLL_Y, NUMERIC_COLUMN } from '../common/tablePresets';
import type {
  BomLineItem,
  BomQuoteRound,
  ExcelSheetRole,
  ExcelWorkbookParseResult,
} from './types';
import { mergeTargetPriceLookup, parseBomExcelWorkbook } from './engine/bomExcelImporter';
import { DEFAULT_BRIDGE_CONFIG, round2 } from './engine/bomEngine';

interface BomImportModalProps {
  open: boolean;
  activeProjectName: string;
  onClose: () => void;
  onImportAsNewRound: (round: BomQuoteRound) => void;
  onImportAsNewProject: (projectName: string, round: BomQuoteRound) => void;
}

const ROLE_TAG: Record<ExcelSheetRole, { label: string; color?: string }> = {
  bom_detail: { label: 'BOM 明细', color: 'blue' },
  target_price: { label: '目标价表', color: 'green' },
  price_negotiation: { label: '价格沟通', color: 'purple' },
  unknown: { label: '通用表' },
};

const BomImportModal: React.FC<BomImportModalProps> = ({
  open,
  activeProjectName,
  onClose,
  onImportAsNewRound,
  onImportAsNewProject,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [rawBuffer, setRawBuffer] = useState<ArrayBuffer | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [sourcePricesAreTaxed, setSourcePricesAreTaxed] = useState(true);
  const [selectedSheetName, setSelectedSheetName] = useState<string>('');
  const [mergeTargetPrices, setMergeTargetPrices] = useState(true);
  const [importTarget, setImportTarget] = useState<'new_round' | 'new_project'>('new_round');
  const [roundName, setRoundName] = useState('');
  const [projectName, setProjectName] = useState('');

  const parsedWorkbook = useMemo<ExcelWorkbookParseResult | null>(() => {
    if (!rawBuffer || !fileName) return null;
    try {
      return parseBomExcelWorkbook(rawBuffer, fileName, {
        sourcePricesAreTaxed,
        sourceTaxRate: 0.13,
      });
    } catch {
      return null;
    }
  }, [rawBuffer, fileName, sourcePricesAreTaxed]);

  const activeSheet = useMemo(() => {
    if (!parsedWorkbook) return null;
    return (
      parsedWorkbook.sheets.find((s) => s.sheetName === selectedSheetName) ??
      parsedWorkbook.sheets.find((s) => s.sheetName === parsedWorkbook.recommendedBomSheet) ??
      parsedWorkbook.sheets[0] ??
      null
    );
  }, [parsedWorkbook, selectedSheetName]);

  const previewItems = useMemo(() => {
    if (!activeSheet || !parsedWorkbook) return [];
    if (
      mergeTargetPrices &&
      activeSheet.role !== 'target_price' &&
      Object.keys(parsedWorkbook.targetPriceLookup).length > 0
    ) {
      return mergeTargetPriceLookup(activeSheet.items, parsedWorkbook.targetPriceLookup).items;
    }
    return activeSheet.items;
  }, [activeSheet, parsedWorkbook, mergeTargetPrices]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const result = parseBomExcelWorkbook(buf, file.name, {
        sourcePricesAreTaxed,
        sourceTaxRate: 0.13,
      });
      setRawBuffer(buf);
      setFileName(file.name);
      const rec = result.recommendedBomSheet ?? result.sheets[0]?.sheetName ?? '';
      setSelectedSheetName(rec);
      const baseTitle = file.name.replace(/\.(xlsx|xls|csv)$/i, '');
      setProjectName(baseTitle);
      setRoundName(rec || `导入 ${new Date().toISOString().slice(0, 10)}`);
    } catch {
      message.error('Excel 文件解析失败，请确认文件未损坏且为标准 .xlsx/.xls 格式');
    }
    e.target.value = '';
  };

  const handleConfirmImport = () => {
    if (!activeSheet) {
      message.warning('请先选择要导入的 Excel 文件');
      return;
    }
    const now = new Date();
    const stamp = now.getTime();

    if (activeSheet.role === 'price_negotiation' && activeSheet.negotiationRounds.length > 0) {
      const first = activeSheet.negotiationRounds[0];
      const lumpRound: BomQuoteRound = {
        id: `round-${stamp}`,
        name: roundName.trim() || first.name,
        date: first.date?.slice(0, 10) || now.toISOString().slice(0, 10),
        kind: 'lump_sum',
        lumpSumTaxed: first.lumpSumTaxed ?? 0,
        note: first.note ?? `从 ${fileName} / ${activeSheet.sheetName} 导入`,
        items: [],
        bridgeSnapshot: { ...DEFAULT_BRIDGE_CONFIG },
        createdAt: now.toISOString(),
      };
      if (importTarget === 'new_project') {
        onImportAsNewProject(projectName.trim() || fileName, lumpRound);
      } else {
        onImportAsNewRound(lumpRound);
      }
      handleResetAndClose();
      return;
    }

    if (previewItems.length === 0) {
      message.warning('当前工作表未解析出有效 BOM 明细行，请切换其他工作表');
      return;
    }

    const newRound: BomQuoteRound = {
      id: `round-${stamp}`,
      name: roundName.trim() || activeSheet.sheetName,
      date: now.toISOString().slice(0, 10),
      kind: 'itemized',
      note: `导入自 ${fileName}（工作表：${activeSheet.sheetName}，共 ${previewItems.length} 项）`,
      items: previewItems,
      bridgeSnapshot: { ...DEFAULT_BRIDGE_CONFIG },
      createdAt: now.toISOString(),
    };

    if (importTarget === 'new_project') {
      onImportAsNewProject(projectName.trim() || fileName.replace(/\.(xlsx|xls)$/i, ''), newRound);
    } else {
      onImportAsNewRound(newRound);
    }
    handleResetAndClose();
  };

  const handleResetAndClose = () => {
    setRawBuffer(null);
    setFileName('');
    setSelectedSheetName('');
    onClose();
  };

  const previewColumns: ColumnsType<BomLineItem> = [
    { title: '行号', dataIndex: 'sourceRowIndex', width: 64, ...NUMERIC_COLUMN },
    { title: '子系统', dataIndex: 'subsystem', width: 100, ellipsis: true },
    {
      title: '零件名称',
      key: 'name',
      width: 190,
      render: (_, r) => (
        <div className="flex items-center gap-1 flex-wrap">
          <span className="font-medium text-1">{r.name}</span>
          {r.pricingMode === 'package_master' && (
            <Tag color="geekblue" className="m-0">
              打包主行
            </Tag>
          )}
          {r.pricingMode === 'package_member' && <Tag className="m-0">打包子行</Tag>}
        </div>
      ),
    },
    {
      title: '用量',
      key: 'qty',
      width: 72,
      ...NUMERIC_COLUMN,
      render: (_, r) => `${r.quantity} ${r.unit}`,
    },
    {
      title: '不含税报价(元)',
      key: 'quote',
      width: 120,
      ...NUMERIC_COLUMN,
      render: (_, r) => {
        if (r.pricingMode === 'package_member') return <span className="text-3">归入主行</span>;
        const v = r.pricingMode === 'package_master' ? r.packageTotalQuoteUntaxed : r.unitQuotePriceUntaxed;
        return v !== null && v !== undefined ? (
          <span className="font-mono tabular-nums">¥{round2(v).toLocaleString('zh-CN')}</span>
        ) : (
          <Tag color="warning" className="m-0">
            待核价
          </Tag>
        );
      },
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 82,
      render: (st: BomLineItem['status']) =>
        st === 'cancelled' ? (
          <Tag className="m-0">已取消</Tag>
        ) : st === 'pending_verify' ? (
          <Tag color="warning" className="m-0">
            待核价
          </Tag>
        ) : (
          <Tag color="success" className="m-0">
            生效
          </Tag>
        ),
    },
    { title: '备注', dataIndex: 'remark', width: 160, ellipsis: true },
  ];

  return (
    <Modal
      title="导入整车 BOM Excel"
      open={open}
      onCancel={handleResetAndClose}
      onOk={handleConfirmImport}
      okText="确认导入"
      okButtonProps={{ disabled: !activeSheet }}
      width={860}
      destroyOnHidden
    >
      <div className="space-y-3 pt-1">
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={(e) => void handleFileChange(e)}
        />

        {/* 文件选择区 */}
        <div className="rounded-lg border border-dashed border-default surface-inset p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileExcelOutlined className="text-[20px] text-brand shrink-0" />
            <div className="min-w-0">
              <div className="text-body font-medium text-1 truncate">
                {fileName || '支持多 Sheet 整车 BOM 报价表（.xlsx / .xls）'}
              </div>
              <div className="text-caption text-3">
                自动识别多行合并标题、纵向合并打包价、无表头末列备注及公式空缓存回退
              </div>
            </div>
          </div>
          <Button icon={<UploadOutlined />} onClick={() => fileInputRef.current?.click()}>
            {fileName ? '重新选择文件' : '选择 Excel 文件'}
          </Button>
        </div>

        {parsedWorkbook && activeSheet && (
          <>
            {/* 导入配置区 */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-lg border border-default surface-container p-3">
              <div className="space-y-2">
                <div className="text-aux text-3">选择要导入的工作表（共 {parsedWorkbook.sheets.length} 个）</div>
                <Select
                  className="w-full"
                  value={activeSheet.sheetName}
                  onChange={(v) => {
                    setSelectedSheetName(v);
                    setRoundName(v);
                  }}
                  options={parsedWorkbook.sheets.map((s) => ({
                    value: s.sheetName,
                    label: `${s.sheetName}（${ROLE_TAG[s.role].label} · ${s.validRowCount} 条）`,
                  }))}
                />
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Radio.Group
                    size="small"
                    value={sourcePricesAreTaxed}
                    onChange={(e) => setSourcePricesAreTaxed(e.target.value)}
                    options={[
                      { label: '原表为含税价(13%)', value: true },
                      { label: '原表为不含税价', value: false },
                    ]}
                  />
                  {Object.keys(parsedWorkbook.targetPriceLookup).length > 0 &&
                    activeSheet.role !== 'target_price' && (
                      <Checkbox
                        checked={mergeTargetPrices}
                        onChange={(e) => setMergeTargetPrices(e.target.checked)}
                      >
                        自动合并「目标价」表
                      </Checkbox>
                    )}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-aux text-3">导入落点</div>
                <Radio.Group
                  size="small"
                  value={importTarget}
                  onChange={(e) => setImportTarget(e.target.value)}
                  options={[
                    { label: `追加至「${activeProjectName}」新轮次`, value: 'new_round' },
                    { label: '新建独立 BOM 项目', value: 'new_project' },
                  ]}
                />
                <div className="grid grid-cols-2 gap-2">
                  {importTarget === 'new_project' && (
                    <Input
                      size="small"
                      value={projectName}
                      onChange={(e) => setProjectName(e.target.value)}
                      placeholder="新项目名称"
                    />
                  )}
                  <Input
                    size="small"
                    value={roundName}
                    onChange={(e) => setRoundName(e.target.value)}
                    placeholder="轮次名称"
                    className={importTarget === 'new_round' ? 'col-span-2' : ''}
                  />
                </div>
              </div>
            </div>

            {activeSheet.warnings.length > 0 && (
              <Alert
                type="info"
                showIcon
                title="解析诊断提示"
                description={
                  <ul className="m-0 pl-4 space-y-0.5 text-caption">
                    {activeSheet.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                }
              />
            )}

            {activeSheet.role === 'price_negotiation' ? (
              <Alert
                type="success"
                showIcon
                title={`识别到 ${activeSheet.negotiationRounds.length} 条价格沟通记录`}
                description="确认导入后将生成「一口价谈判」轮次，便于与明细轮次直接对比总额差距。"
              />
            ) : (
              <DataTable<BomLineItem>
                dataSource={previewItems}
                columns={previewColumns}
                rowKey="id"
                scrollX={780}
                scrollY={MODAL_TABLE_SCROLL_Y}
                pagination={compactPagination()}
              />
            )}
          </>
        )}
      </div>
    </Modal>
  );
};

export default BomImportModal;
