import React, { useRef, useState } from 'react';
import { Alert, Button, Empty, Input, Popconfirm, Select, Tag, message } from 'antd';
import {
  DeleteOutlined,
  PictureOutlined,
  RobotOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { useAdasScenarioStore } from '../../store/adasScenarioStore';
import type { AdasSceneDocument, SceneAssetRef } from '../../types/adasScenario';
import {
  buildImageBeautifyPrompt,
  generateSceneImageWithModel,
  type AiClientError,
} from '../../utils/adasScenario/aiClient';
import { rasterizeSvgToPngBlob } from '../../utils/adasScenario/exportUtils';
import {
  MAX_SINGLE_ASSET_BYTES,
  isValidAssetFileName,
  normalizeAssetFileName,
} from '../../utils/adasScenario/schema';
import { encodeBytesToDataUrl } from '../../utils/adasScenario/storage';

export interface ScenarioAssetsPanelProps {
  scene: AdasSceneDocument;
  filterKind: 'ai_render' | 'reference';
  assetDataUrls: Record<string, string>;
  getExportSvg: () => string | null;
  onAddAsset: (ref: SceneAssetRef, dataUrl: string) => void;
  onDeleteAsset: (assetId: string) => void;
}

const KIND_LABELS: Record<SceneAssetRef['kind'], string> = {
  ai_render: 'AI 渲染效果图',
  real_photo: '实景照片',
  system_ui: '系统截图',
};

function sanitizeUploadedFileName(rawName: string): string {
  const lower = normalizeAssetFileName(rawName);
  if (isValidAssetFileName(lower)) return lower;
  const extMatch = /\.(png|jpg|jpeg|webp)$/i.exec(lower);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'png';
  const stem = lower
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${stem || 'asset'}-${Date.now().toString(36).slice(-4)}.${ext}`;
}

const ScenarioAssetsPanel: React.FC<ScenarioAssetsPanelProps> = ({
  scene,
  filterKind,
  assetDataUrls,
  getExportSvg,
  onAddAsset,
  onDeleteAsset,
}) => {
  const imageModel = useAdasScenarioStore((s) => s.imageModel);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [uploadKind, setUploadKind] = useState<SceneAssetRef['kind']>(
    filterKind === 'ai_render' ? 'ai_render' : 'real_photo',
  );
  const [customPrompt, setCustomPrompt] = useState<string>('');
  const [generating, setGenerating] = useState<boolean>(false);
  const [aiError, setAiError] = useState<AiClientError | null>(null);

  const visibleAssets = (scene.assets ?? []).filter((a) =>
    filterKind === 'ai_render' ? a.kind === 'ai_render' : a.kind !== 'ai_render',
  );

  const handleManualUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > MAX_SINGLE_ASSET_BYTES) {
      message.error(`图片大小超出 10MB 上限（当前 ${(file.size / 1024 / 1024).toFixed(2)}MB）`);
      return;
    }

    const fileName = sanitizeUploadedFileName(file.name);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const dataUrl = encodeBytesToDataUrl(bytes, fileName);

    const ref: SceneAssetRef = {
      id: `asset-${Date.now().toString(36)}`,
      kind: filterKind === 'ai_render' ? 'ai_render' : uploadKind,
      title: file.name.replace(/\.[^.]+$/, ''),
      fileName,
      createdAt: new Date().toISOString(),
    };
    onAddAsset(ref, dataUrl);
    message.success(`已添加附件「${ref.title}」（点击顶部「保存」持久化到磁盘）`);
  };

  const handleGenerateImage = async (mode: 'edit' | 'generate') => {
    setGenerating(true);
    setAiError(null);
    try {
      let baseBlob: Blob | undefined;
      if (mode === 'edit') {
        const svgStr = getExportSvg();
        if (svgStr) {
          baseBlob = await rasterizeSvgToPngBlob(svgStr, { scale: 2 });
        }
      }

      const prompt = buildImageBeautifyPrompt(scene, customPrompt);
      const res = await generateSceneImageWithModel(imageModel, {
        prompt,
        mode,
        baseImagePngBlob: baseBlob,
      });

      if (!res.ok) {
        setAiError(res.error);
        return;
      }

      const fileName = `ai-render-${Date.now().toString(36)}.png`;
      const ref: SceneAssetRef = {
        id: `render-${Date.now().toString(36)}`,
        kind: 'ai_render',
        title: mode === 'edit' ? 'AI 工程图美化' : 'AI 文生图渲染',
        fileName,
        prompt,
        createdAt: new Date().toISOString(),
      };
      onAddAsset(ref, res.dataUrl);
      message.success('已生成 AI 渲染图并挂载至当前场景');
    } catch (err) {
      setAiError({
        code: 'HTTP_ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div
      data-testid="scenario-assets-panel"
      className="w-full h-full min-h-0 flex flex-col gap-3 rounded-lg border border-default surface-card p-3.5 overflow-y-auto"
    >
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={handleManualUpload}
      />

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-default">
        <div className="flex items-center gap-2">
          <PictureOutlined className="text-brand" />
          <span className="text-body font-semibold text-1">
            {filterKind === 'ai_render' ? 'AI 渲染效果图（双层视觉资产）' : '实景照片 / 系统界面截图'}
          </span>
          <Tag className="m-0">{visibleAssets.length} 张</Tag>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {filterKind === 'reference' && (
            <Select
              size="small"
              value={uploadKind}
              onChange={(v) => setUploadKind(v)}
              className="w-[120px]"
              options={[
                { label: '实景照片', value: 'real_photo' },
                { label: '系统截图', value: 'system_ui' },
              ]}
            />
          )}
          <Button
            size="small"
            icon={<UploadOutlined />}
            onClick={() => uploadInputRef.current?.click()}
          >
            上传图片（≤10MB）
          </Button>
        </div>
      </div>

      {/* AI image generation controls when in ai_render view */}
      {filterKind === 'ai_render' && (
        <div className="rounded-md border border-default surface-inset p-3 space-y-2">
          <div className="text-caption font-medium text-2">
            以当前 SVG 工程图为构图底图美化（OpenAI 兼容 `/v1/images/edits`）
          </div>
          <div className="flex items-center gap-2">
            <Input
              size="small"
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder="可选补充风格指令，如：等轴测工业汇报风、白天园区实景材质..."
            />
            <Button
              size="small"
              type="primary"
              icon={<RobotOutlined />}
              loading={generating}
              onClick={() => void handleGenerateImage('edit')}
            >
              AI 图生图美化
            </Button>
          </div>
          {aiError && (
            <Alert
              type="warning"
              showIcon
              message={aiError.message}
              description={
                <div className="space-y-1.5">
                  {aiError.hint && <div className="text-caption">{aiError.hint}</div>}
                  {aiError.canFallbackToTextToImage && (
                    <Button
                      size="small"
                      loading={generating}
                      onClick={() => void handleGenerateImage('generate')}
                    >
                      一键降级为纯提示词文生图（/images/generations）
                    </Button>
                  )}
                </div>
              }
            />
          )}
        </div>
      )}

      {/* Asset gallery */}
      {visibleAssets.length === 0 ? (
        <div className="flex-1 flex items-center justify-center py-10">
          <Empty
            description={
              filterKind === 'ai_render'
                ? '暂无 AI 渲染效果图，可使用上方图生图美化或手动上传汇报效果图'
                : '暂无实景照片或系统截图，点击右上角上传（如 NEM 开关截图、实景修图对比）'
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {visibleAssets.map((asset) => {
            const url = assetDataUrls[asset.fileName];
            return (
              <div
                key={asset.id}
                className="rounded-lg border border-default surface-inset overflow-hidden flex flex-col"
              >
                <div className="px-3 py-2 border-b border-default flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-1.5">
                    <Tag className="m-0 shrink-0">{KIND_LABELS[asset.kind]}</Tag>
                    <span className="text-aux font-medium text-1 truncate">{asset.title}</span>
                  </div>
                  <Popconfirm
                    title="移除该图片资产？"
                    okText="移除"
                    cancelText="取消"
                    onConfirm={() => onDeleteAsset(asset.id)}
                  >
                    <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                  </Popconfirm>
                </div>

                <div className="p-2 flex items-center justify-center min-h-[220px] bg-surface-canvas">
                  {url ? (
                    <img
                      src={url}
                      alt={asset.title}
                      className="max-w-full max-h-[360px] object-contain rounded"
                    />
                  ) : (
                    <div className="text-caption text-3 text-center py-8">
                      图片文件 <code className="font-mono">{asset.fileName}</code> 未找到（占位显示）
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ScenarioAssetsPanel;
