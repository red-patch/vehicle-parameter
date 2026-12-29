import { useState } from 'react';
import { Button, Input, Modal, Segmented, Select, Space, message } from 'antd';
import { useVehicleStore } from '../../../store/vehicleStore';
import {
  applyCargoTransfer,
  BUILTIN_CARGO_TEMPLATES,
  extractCargoTransferFromAsset,
  instantiateSchemeFromTemplate,
  parseImportedSchemeJson,
  type CargoScheme,
  type CargoTemplate,
} from '../../../utils/cargoBox';

interface CargoImportModalProps {
  open: boolean;
  projectId: string;
  activeScheme: CargoScheme | null;
  personalTemplates: CargoTemplate[];
  onClose: () => void;
  onCreateScheme: (scheme: CargoScheme) => void;
  onUpdateActiveScheme: (scheme: CargoScheme) => void;
}

export function CargoImportModal({
  open,
  projectId,
  activeScheme,
  personalTemplates,
  onClose,
  onCreateScheme,
  onUpdateActiveScheme,
}: CargoImportModalProps) {
  const assetFiles = useVehicleStore((s) => s.assetFiles);
  const latestDesignerPayload = useVehicleStore((s) => s.latestCargoBoxSnapshot);

  const [tab, setTab] = useState<'template' | 'asset' | 'designer' | 'json'>('template');
  const [tplId, setTplId] = useState(BUILTIN_CARGO_TEMPLATES[0].id);
  const [customName, setCustomName] = useState('');
  const [selectedAssetFile, setSelectedAssetFile] = useState<string>('');
  const [designerMode, setDesignerMode] = useState<'full' | 'chassis_only'>('chassis_only');
  const [jsonText, setJsonText] = useState('');

  const allTemplates = [...BUILTIN_CARGO_TEMPLATES, ...personalTemplates];

  const handleConfirmTemplate = () => {
    const tpl = allTemplates.find((t) => t.id === tplId) ?? BUILTIN_CARGO_TEMPLATES[0];
    const scheme = instantiateSchemeFromTemplate(tpl, projectId, customName.trim() || undefined);
    onCreateScheme(scheme);
    message.success(`已新建方案「${scheme.name}」`);
    setCustomName('');
    onClose();
  };

  const handleConfirmAsset = () => {
    const sheet = assetFiles.find((f) => f.fileName === selectedAssetFile);
    if (!sheet) {
      message.warning('请先选择一款车型资产');
      return;
    }
    const base = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[1], projectId, customName.trim() || `${sheet.productName || sheet.fileName} 货箱`);
    const extracted = extractCargoTransferFromAsset(sheet);
    const { scheme } = applyCargoTransfer(base, extracted.payload, 'full');
    onCreateScheme(scheme);
    message.success(`已只读导入「${sheet.productName || sheet.fileName}」（不回写原车）`);
    onClose();
  };

  const handleConfirmDesigner = () => {
    if (!latestDesignerPayload) {
      message.warning('尚未打开过「整车设计」模块，请先切到整车设计生成快照');
      return;
    }
    if (designerMode === 'chassis_only' && activeScheme) {
      const { scheme } = applyCargoTransfer(activeScheme, latestDesignerPayload, 'chassis_only');
      onUpdateActiveScheme(scheme);
      message.success('已导入 L 型底盘与标准外廓（保留当前货箱）');
    } else {
      const base = instantiateSchemeFromTemplate(BUILTIN_CARGO_TEMPLATES[1], projectId, customName.trim() || `整车设计快照方案`);
      const { scheme } = applyCargoTransfer(base, latestDesignerPayload, 'full');
      onCreateScheme(scheme);
      message.success('已从整车设计导入新建方案（地板离地高已按 platformHeight + cargoWallThickness 换算）');
    }
    onClose();
  };

  const handleConfirmJson = () => {
    const { scheme, error } = parseImportedSchemeJson(jsonText);
    if (!scheme || error) {
      message.error(error ?? 'JSON 校验失败');
      return;
    }
    onCreateScheme({
      ...scheme,
      id: `scheme-imp-${Date.now()}`,
      projectId,
      name: customName.trim() || `${scheme.name}（导入）`,
      updatedAt: new Date().toISOString(),
    });
    message.success('已导入 JSON 方案并另存');
    setJsonText('');
    onClose();
  };

  return (
    <Modal
      open={open}
      title="新建或导入货箱方案"
      onCancel={onClose}
      footer={null}
      width={560}
      destroyOnHidden
    >
      <div className="space-y-3">
        <Segmented
          block
          value={tab}
          onChange={(v) => setTab(v as typeof tab)}
          options={[
            { label: '模板 / 空白', value: 'template' },
            { label: '车型资产', value: 'asset' },
            { label: '整车设计快照', value: 'designer' },
            { label: 'JSON 导入', value: 'json' },
          ]}
        />

        <Input
          placeholder="可选：自定义新方案名称"
          value={customName}
          onChange={(e) => setCustomName(e.target.value)}
        />

        {tab === 'template' && (
          <div className="space-y-2">
            <Select
              className="w-full"
              value={tplId}
              onChange={setTplId}
              options={allTemplates.map((t) => ({
                label: `${t.isBuiltin ? '[内置]' : '[个人]'} ${t.name}`,
                value: t.id,
              }))}
            />
            <div className="text-caption text-3">
              {allTemplates.find((t) => t.id === tplId)?.description}
            </div>
            <Button type="primary" onClick={handleConfirmTemplate}>从模板新建</Button>
          </div>
        )}

        {tab === 'asset' && (
          <div className="space-y-2">
            <Select
              className="w-full"
              placeholder="选择已加载的车型资产"
              value={selectedAssetFile || undefined}
              onChange={setSelectedAssetFile}
              options={assetFiles.map((f) => ({
                label: f.productName || f.fileName,
                value: f.fileName,
              }))}
            />
            <div className="text-caption text-3">仅只读提取厢体内尺寸、地板离地高与外廓，后续编辑不回写原车。</div>
            <Button type="primary" onClick={handleConfirmAsset}>确认导入</Button>
          </div>
        )}

        {tab === 'designer' && (
          <div className="space-y-2">
            <Segmented
              value={designerMode}
              onChange={(v) => setDesignerMode(v as 'full' | 'chassis_only')}
              options={[
                { label: '仅取底盘与标准外廓（保留当前货箱）', value: 'chassis_only' },
                { label: '全量新建（换算地板离地高）', value: 'full' },
              ]}
            />
            {latestDesignerPayload ? (
              <div className="p-2 rounded bg-surface-3 text-caption space-y-0.5 tabular-nums">
                <div>来源：{latestDesignerPayload.sourceLabel}</div>
                <div>前模块长 {latestDesignerPayload.chassis?.frontModuleLengthMm} mm · 间隙 {latestDesignerPayload.chassis?.cargoGapMm} mm · 平台高 {latestDesignerPayload.chassis?.platformHeightMm} mm</div>
                <div>换算公式：内地板离地高 = platformHeight + cargoWallThickness</div>
              </div>
            ) : (
              <div className="text-caption text-3">当前会话尚未采集整车设计快照，请先切换一次「整车设计」页。</div>
            )}
            <Button type="primary" disabled={!latestDesignerPayload} onClick={handleConfirmDesigner}>
              确认导入
            </Button>
          </div>
        )}

        {tab === 'json' && (
          <div className="space-y-2">
            <Input.TextArea
              rows={6}
              placeholder="粘贴导出的货箱方案 JSON 内容…"
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
            />
            <Space>
              <Button type="primary" onClick={handleConfirmJson}>校验并另存</Button>
            </Space>
          </div>
        )}
      </div>
    </Modal>
  );
}
