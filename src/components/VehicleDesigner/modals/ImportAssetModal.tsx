import { useMemo, useState } from 'react';
import { Alert, Button, Empty, Modal, Spin, Tag, message } from 'antd';
import { DatabaseOutlined } from '@ant-design/icons';
import SearchInput from '../../common/SearchInput';
import { useAssetLibrarySnapshot } from '../../../hooks/useAssetLibrarySnapshot';
import { useVehicleStore } from '../../../store/vehicleStore';
import { loadAssetFile, type AssetFileInfo } from '../../../utils/assetManager';
import {
  LIBRARY_PATH_MISSING_TEXT,
  openLibraryPathSettings,
} from '../../../utils/libraryPathPrompt';
import { extractDesignerParamsFromAsset, type MatchedAssetField } from '../engine/assetBridge';
import type { VehicleParams } from '../types';

interface ImportAssetModalProps {
  open: boolean;
  onClose: () => void;
  onApply: (patch: Partial<VehicleParams>, sourceLabel: string) => void;
}

const ImportAssetModal = ({ open, onClose, onApply }: ImportAssetModalProps) => {
  const assetLibraryPath = useVehicleStore(s => s.assetLibraryPath);
  const { infos, latestSet, loading } = useAssetLibrarySnapshot();

  const [query, setQuery] = useState('');
  const [selectedFile, setSelectedFile] = useState<AssetFileInfo | null>(null);
  const [parsing, setParsing] = useState(false);
  const [previewPatch, setPreviewPatch] = useState<Partial<VehicleParams> | null>(null);
  const [matchedFields, setMatchedFields] = useState<MatchedAssetField[]>([]);

  const visibleAssets = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = infos.filter(i => latestSet.has(i.fileName) || latestSet.size === 0);
    if (!q) return list.slice(0, 60);
    return list
      .filter(
        i =>
          i.productName.toLowerCase().includes(q) ||
          i.fileName.toLowerCase().includes(q) ||
          (i.announceNos || []).some(a => a.toLowerCase().includes(q)),
      )
      .slice(0, 60);
  }, [infos, latestSet, query]);

  const handleSelectAsset = async (info: AssetFileInfo) => {
    if (!assetLibraryPath) return;
    setSelectedFile(info);
    setParsing(true);
    try {
      const sheet = await loadAssetFile(assetLibraryPath, info.fileName);
      if (!sheet) {
        message.error('无法读取该资产文件内容');
        setPreviewPatch(null);
        setMatchedFields([]);
        return;
      }
      const res = extractDesignerParamsFromAsset(sheet);
      setPreviewPatch(res.patch);
      setMatchedFields(res.matchedFields);
    } finally {
      setParsing(false);
    }
  };

  const handleConfirm = () => {
    if (!selectedFile || !previewPatch || matchedFields.length === 0) return;
    onApply(previewPatch, selectedFile.productName || selectedFile.fileName);
    onClose();
  };

  return (
    <Modal
      title="从车型资产库导入设计基准"
      open={open}
      onCancel={onClose}
      onOk={handleConfirm}
      okText="载入设计器"
      cancelText="取消"
      okButtonProps={{ disabled: !previewPatch || matchedFields.length === 0 }}
      width={720}
      destroyOnHidden
    >
      {!assetLibraryPath ? (
        <div className="py-6 flex flex-col items-center gap-3">
          <Empty description={LIBRARY_PATH_MISSING_TEXT} />
          <Button type="primary" onClick={() => { onClose(); openLibraryPathSettings(); }}>
            去设置资产库目录
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-12 gap-3 pt-2" style={{ minHeight: 340 }}>
          {/* 左：资产搜索与清单 */}
          <div className="col-span-6 flex flex-col gap-2 border-r border-default pr-3">
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="按车型名、文件名或公告号搜索…"
              width="fluid"
            />
            <div className="flex-1 overflow-y-auto flex flex-col gap-1 max-h-[300px]">
              {loading ? (
                <div className="py-10 flex justify-center">
                  <Spin />
                </div>
              ) : visibleAssets.length === 0 ? (
                <Empty description="没有匹配的车型资产" />
              ) : (
                visibleAssets.map(info => {
                  const isActive = selectedFile?.fileName === info.fileName;
                  return (
                    <button
                      key={info.fileName}
                      type="button"
                      onClick={() => void handleSelectAsset(info)}
                      className="text-left px-2.5 py-2 rounded-md border transition-colors cursor-pointer"
                      style={{
                        background: isActive ? 'var(--brand-weak)' : 'var(--surface-2)',
                        borderColor: isActive ? 'var(--brand)' : 'var(--border-default)',
                      }}
                    >
                      <div className="flex items-center gap-1.5 text-1 font-medium truncate" style={{ fontSize: 'var(--fs-body)' }}>
                        <DatabaseOutlined className="text-brand shrink-0" />
                        <span className="truncate">{info.productName}</span>
                      </div>
                      <div className="text-3 truncate mt-0.5" style={{ fontSize: 'var(--fs-caption)' }}>
                        {info.filledParams}/{info.totalParams} 项参数
                        {info.announceNos?.[0] ? ` · ${info.announceNos[0]}` : ''}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* 右：命中参数预览 */}
          <div className="col-span-6 flex flex-col gap-2">
            <div className="text-2 font-medium" style={{ fontSize: 'var(--fs-aux)' }}>
              自动映射参数预览（{matchedFields.length} 项）
            </div>
            {parsing ? (
              <div className="py-10 flex justify-center">
                <Spin />
              </div>
            ) : !selectedFile ? (
              <div className="text-3 py-10 text-center" style={{ fontSize: 'var(--fs-aux)' }}>
                请在左侧选择一台车型，预览可同步到设计器的几何、三电与动力参数
              </div>
            ) : matchedFields.length === 0 ? (
              <Alert
                type="warning"
                showIcon
                message="未识别到可直接映射的尺寸或三电字段"
                description="请确认该车型资产包含「轴距」「外廓尺寸」「电池电量」等标准参数名。"
              />
            ) : (
              <div className="flex-1 overflow-y-auto flex flex-col gap-1.5 max-h-[300px]">
                {matchedFields.map(item => (
                  <div
                    key={String(item.targetKey)}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-default"
                    style={{ background: 'var(--surface-3)', fontSize: 'var(--fs-aux)' }}
                  >
                    <div className="min-w-0">
                      <div className="text-1 font-medium truncate">{item.targetLabel}</div>
                      <div className="text-3 truncate" style={{ fontSize: 'var(--fs-caption)' }}>
                        来自「{item.assetField}」
                      </div>
                    </div>
                    <Tag className="font-mono shrink-0" style={{ margin: 0 }}>
                      {item.value}
                    </Tag>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};

export default ImportAssetModal;
