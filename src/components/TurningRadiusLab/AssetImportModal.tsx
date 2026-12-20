import React, { useMemo, useState } from 'react';
import { Button, Empty, Modal, Tag, Tooltip } from 'antd';
import { DatabaseOutlined } from '@ant-design/icons';
import SearchInput from '../common/SearchInput';
import { useVehicleStore } from '../../store/vehicleStore';
import type { SheetData } from '../../types';
import {
  countEstimatedFields,
  extractTurningConfigFromAsset,
  type ExtractedTurningAsset,
} from '../../utils/assetGeometryBridge';

interface AssetImportModalProps {
  open: boolean;
  onClose: () => void;
  competitorCount: number;
  onImport: (extracted: ExtractedTurningAsset, targetRole: 'primary' | 'competitor') => void;
}

interface CandidateAssetItem {
  key: string;
  productName: string;
  fileName: string;
  sourceLabel: '活体资产' | '工作区导入';
  sheet: SheetData;
  extracted: ExtractedTurningAsset;
}

const AssetImportModal: React.FC<AssetImportModalProps> = ({
  open,
  onClose,
  competitorCount,
  onImport,
}) => {
  const assetFiles = useVehicleStore((s) => s.assetFiles);
  const uploadedFiles = useVehicleStore((s) => s.uploadedFiles);
  const [keyword, setKeyword] = useState('');

  const candidates = useMemo<CandidateAssetItem[]>(() => {
    const items: CandidateAssetItem[] = [];
    const seen = new Set<string>();

    const collectFromSheets = (sheets: SheetData[], sourceLabel: '活体资产' | '工作区导入') => {
      for (const sheet of sheets) {
        const productNames = Array.from(
          new Set(sheet.data.map((row) => row.productName || sheet.fileName)),
        );
        for (const productName of productNames) {
          const key = `${sourceLabel}::${sheet.fileName}::${productName}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const extracted = extractTurningConfigFromAsset(sheet, { productName });
          items.push({
            key,
            productName,
            fileName: sheet.fileName,
            sourceLabel,
            sheet,
            extracted,
          });
        }
      }
    };

    collectFromSheets(assetFiles, '活体资产');
    collectFromSheets(uploadedFiles, '工作区导入');
    return items;
  }, [assetFiles, uploadedFiles]);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) =>
        c.productName.toLowerCase().includes(q) ||
        c.fileName.toLowerCase().includes(q),
    );
  }, [candidates, keyword]);

  const competitorFull = competitorCount >= 3;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={680}
      title={
        <div className="flex items-center gap-2">
          <DatabaseOutlined className="text-brand" />
          <span>从 VPW 资产库 / 工作区只读导入</span>
          <Tag className="m-0 text-caption">只读副本 · 0 写盘</Tag>
        </div>
      }
    >
      <div className="space-y-3 pt-1">
        <SearchInput
          width="fluid"
          placeholder="搜索车型名称或资产文件名…"
          value={keyword}
          onChange={setKeyword}
        />

        {filtered.length === 0 ? (
          <div className="py-8">
            <Empty
              description={
                candidates.length === 0
                  ? '当前工作区暂无已激活的活体资产或导入车型，请先在「车型资产」中勾选车型加入工作集'
                  : '未找到匹配的车型'
              }
            />
          </div>
        ) : (
          <div className="max-h-[400px] overflow-y-auto space-y-2 pr-1">
            {filtered.map((item) => {
              const { input, fieldSources, missingRequired, nominalTurningRadiusM } = item.extracted;
              const estCount = countEstimatedFields(fieldSources);
              const overallL = input.frontOverhangM + input.wheelbaseM + input.rearOverhangM;

              return (
                <div
                  key={item.key}
                  className="p-2.5 rounded-lg border border-default surface-inset flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-body font-semibold text-1 truncate">{item.productName}</span>
                      <Tag color={item.sourceLabel === '活体资产' ? 'blue' : 'default'} className="m-0 text-[11px]">
                        {item.sourceLabel}
                      </Tag>
                      {nominalTurningRadiusM !== null && (
                        <Tag color="green" className="m-0 text-[11px] font-mono">
                          标称 R={nominalTurningRadiusM.toFixed(2)}m
                        </Tag>
                      )}
                      {estCount > 0 && (
                        <Tag color="orange" className="m-0 text-[11px]">
                          含 {estCount} 项[估]
                        </Tag>
                      )}
                      {missingRequired.length > 0 && (
                        <Tag color="red" className="m-0 text-[11px]">
                          缺必填: {missingRequired.join('、')}
                        </Tag>
                      )}
                    </div>
                    <div className="text-caption text-3 font-mono">
                      轴距 {input.wheelbaseM.toFixed(2)}m · 车长 {overallL.toFixed(2)}m · 车宽{' '}
                      {input.bodyWidthM.toFixed(2)}m · 反推/默认前轮角 {input.frontSteerDeg.toFixed(1)}°
                    </div>
                  </div>

                  <div className="shrink-0 flex items-center gap-1.5">
                    <Button
                      size="small"
                      type="primary"
                      onClick={() => {
                        onImport(item.extracted, 'primary');
                        onClose();
                      }}
                    >
                      设为主车
                    </Button>
                    <Tooltip title={competitorFull ? '最多支持 3 台竞品对比' : '加入 1+3 竞品对比槽位'}>
                      <Button
                        size="small"
                        disabled={competitorFull}
                        onClick={() => {
                          onImport(item.extracted, 'competitor');
                          onClose();
                        }}
                      >
                        + 竞品
                      </Button>
                    </Tooltip>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
};

export default AssetImportModal;
