// 从车型资产库单向只读导入尾门货台与尾板参数弹窗（严禁回写源资产）

import React, { useMemo, useState } from 'react';
import { Button, Empty, Modal, Tag } from 'antd';
import { DatabaseOutlined } from '@ant-design/icons';
import SearchInput from '../../common/SearchInput';
import { useVehicleStore } from '../../../store/vehicleStore';
import type { SheetData } from '../../../types';
import {
  extractDockVehicleFromAsset,
  type ExtractedDockAsset,
} from '../../../utils/dockFit/assetBridge';

interface ImportAssetDockModalProps {
  open: boolean;
  onClose: () => void;
  onImport: (extracted: ExtractedDockAsset) => void;
}

interface CandidateItem {
  key: string;
  productName: string;
  fileName: string;
  sourceLabel: '活体资产' | '工作区导入';
  extracted: ExtractedDockAsset;
}

const ImportAssetDockModal: React.FC<ImportAssetDockModalProps> = ({
  open,
  onClose,
  onImport,
}) => {
  const assetFiles = useVehicleStore((s) => s.assetFiles);
  const uploadedFiles = useVehicleStore((s) => s.uploadedFiles);
  const [keyword, setKeyword] = useState('');

  const candidates = useMemo<CandidateItem[]>(() => {
    const items: CandidateItem[] = [];
    const seen = new Set<string>();
    const collect = (sheets: SheetData[], sourceLabel: '活体资产' | '工作区导入') => {
      for (const sheet of sheets) {
        const names = Array.from(new Set(sheet.data.map((r) => r.productName || sheet.fileName)));
        for (const productName of names) {
          const key = `${sourceLabel}::${sheet.fileName}::${productName}`;
          if (seen.has(key)) continue;
          seen.add(key);
          items.push({
            key,
            productName,
            fileName: sheet.fileName,
            sourceLabel,
            extracted: extractDockVehicleFromAsset(sheet, productName),
          });
        }
      }
    };
    collect(assetFiles, '活体资产');
    collect(uploadedFiles, '工作区导入');
    // 优先展示含尾板规格的车型
    return items.sort((a, b) => Number(b.extracted.hasTailgateSpec) - Number(a.extracted.hasTailgateSpec));
  }, [assetFiles, uploadedFiles]);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) => c.productName.toLowerCase().includes(q) || c.fileName.toLowerCase().includes(q),
    );
  }, [candidates, keyword]);

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={660}
      title={
        <div className="flex items-center gap-2">
          <DatabaseOutlined className="text-brand" />
          <span>从车型资产库单向导入</span>
          <Tag className="m-0">只读 · 不回写原资产</Tag>
        </div>
      }
    >
      <div className="space-y-3 pt-1">
        <SearchInput
          width="fluid"
          placeholder="搜索车型名称或文件名…"
          value={keyword}
          onChange={setKeyword}
        />

        {filtered.length === 0 ? (
          <Empty description="未找到可导入的车型资产（请先在「车型资产」导入或配置资产库）" />
        ) : (
          <div className="max-h-[380px] overflow-y-auto space-y-2 pr-1">
            {filtered.map((item) => (
              <div
                key={item.key}
                className="p-2.5 rounded-lg border border-default flex items-center justify-between gap-3"
                style={{ background: 'var(--surface-2)' }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-1 truncate">{item.productName}</span>
                    <Tag className="m-0">{item.sourceLabel}</Tag>
                    {item.extracted.hasTailgateSpec && (
                      <Tag color="success" className="m-0">含尾板参数</Tag>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1" style={{ fontSize: 'var(--fs-caption)' }}>
                    {item.extracted.matchedLabels.map((lbl) => (
                      <Tag key={lbl} color="processing" className="m-0">{lbl}</Tag>
                    ))}
                    {item.extracted.missingLabels.map((lbl) => (
                      <Tag key={lbl} className="m-0">缺 {lbl}</Tag>
                    ))}
                  </div>
                </div>
                <Button
                  size="small"
                  type="primary"
                  onClick={() => {
                    onImport(item.extracted);
                    onClose();
                  }}
                >
                  导入
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
};

export default ImportAssetDockModal;
