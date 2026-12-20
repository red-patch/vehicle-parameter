import React, { useState } from 'react';
import { Alert, Button, Input, Modal, Segmented, Space, message } from 'antd';
import { CheckCircleOutlined, CopyOutlined, RobotOutlined, SettingOutlined } from '@ant-design/icons';
import { useAdasScenarioStore } from '../../store/adasScenarioStore';
import { useSettingsStore } from '../../store/settingsStore';
import type { AdasSceneDocument } from '../../types/adasScenario';
import {
  buildCopyableDslPrompt,
  generateSceneDslWithModel,
  validateGeneratedSceneDsl,
  type AiClientError,
  type DslValidationIssue,
} from '../../utils/adasScenario/aiClient';

export interface AiGenerateModalProps {
  open: boolean;
  onClose: () => void;
  onApplyScene: (scene: AdasSceneDocument) => void;
}

const AiGenerateModal: React.FC<AiGenerateModalProps> = ({
  open,
  onClose,
  onApplyScene,
}) => {
  const textModel = useAdasScenarioStore((s) => s.textModel);
  const openSettings = useSettingsStore((s) => s.open);

  const [mode, setMode] = useState<'prompt_paste' | 'model_call'>('prompt_paste');
  const [description, setDescription] = useState<string>('');
  const [jsonText, setJsonText] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [clientError, setClientError] = useState<AiClientError | null>(null);
  const [issues, setIssues] = useState<DslValidationIssue[]>([]);

  const handleCopyPrompt = async () => {
    const prompt = buildCopyableDslPrompt(description);
    try {
      await navigator.clipboard.writeText(prompt);
      message.success('已复制完整 Scene DSL v1 Schema Prompt，可粘贴到任意大模型对话生成 JSON');
    } catch {
      message.error('复制失败，请检查剪贴板权限');
    }
  };

  const handleCallModel = async () => {
    if (!description.trim()) {
      message.warning('请先输入场景描述');
      return;
    }
    setLoading(true);
    setClientError(null);
    setIssues([]);
    try {
      const res = await generateSceneDslWithModel(textModel, description);
      if (res.ok) {
        setJsonText(res.formattedJson);
        message.success('模型生成并通过 Zod + $expr 校验，点击「应用到画布」即可渲染');
      } else {
        setClientError(res.error);
        if (res.rawText) setJsonText(res.rawText);
        if (res.issues) setIssues(res.issues);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleValidateAndApply = () => {
    if (!jsonText.trim()) {
      message.warning('请先粘贴或生成 Scene DSL JSON');
      return;
    }
    const res = validateGeneratedSceneDsl(jsonText);
    if (!res.ok) {
      setIssues(res.issues);
      setClientError(null);
      return;
    }
    setIssues([]);
    setClientError(null);
    onApplyScene(res.scene);
    onClose();
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title="AI / DSL 生成智驾场景"
      width={720}
      destroyOnHidden={false}
      footer={
        <div className="flex items-center justify-between gap-2">
          <Button
            size="small"
            icon={<SettingOutlined />}
            onClick={() => openSettings('agent')}
          >
            配置模型 API
          </Button>
          <Space>
            <Button onClick={onClose}>取消</Button>
            <Button
              type="primary"
              icon={<CheckCircleOutlined />}
              onClick={handleValidateAndApply}
              disabled={!jsonText.trim()}
            >
              校验并应用到画布
            </Button>
          </Space>
        </div>
      }
    >
      <div className="space-y-3">
        <Segmented
          block
          value={mode}
          onChange={(v) => setMode(v as 'prompt_paste' | 'model_call')}
          options={[
            { label: '离线流：一键复制 Prompt / 粘贴 JSON（零配置）', value: 'prompt_paste' },
            { label: '直连流：调用 OpenAI 兼容文本模型', value: 'model_call' },
          ]}
        />

        <div className="space-y-1.5">
          <div className="text-caption font-medium text-2">场景自然语言需求描述</div>
          <Input.TextArea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="例如：双向两车道园区路口，右侧有垂直停车位，自车从南向北左转跨车道泊入，附带扫掠包络与冲突圈..."
          />
          <div className="flex items-center justify-between gap-2">
            <Button size="small" icon={<CopyOutlined />} onClick={() => void handleCopyPrompt()}>
              一键复制含完整 Schema 的 Prompt
            </Button>
            {mode === 'model_call' && (
              <Button
                size="small"
                type="primary"
                icon={<RobotOutlined />}
                loading={loading}
                onClick={() => void handleCallModel()}
              >
                调用 {textModel.model || '文本模型'} 生成 DSL
              </Button>
            )}
          </div>
        </div>

        {clientError && (
          <Alert
            type="error"
            showIcon
            message={clientError.message}
            description={clientError.hint}
          />
        )}

        {issues.length > 0 && (
          <Alert
            type="warning"
            showIcon
            message={`DSL 校验未通过（${issues.length} 处问题），请修正后重试`}
            description={
              <ul className="m-0 pl-4 space-y-0.5 text-caption max-h-[120px] overflow-y-auto">
                {issues.slice(0, 10).map((issue, idx) => (
                  <li key={`${issue.path}-${idx}`}>
                    <code className="font-mono">{issue.path}</code>：{issue.message}
                  </li>
                ))}
              </ul>
            }
          />
        )}

        <div className="space-y-1">
          <div className="text-caption font-medium text-2">
            Scene DSL v1 JSON（强制经过 Zod v4 + $expr 白名单校验门禁）
          </div>
          <Input.TextArea
            rows={10}
            value={jsonText}
            onChange={(e) => {
              setJsonText(e.target.value);
              if (issues.length > 0) setIssues([]);
            }}
            placeholder='粘贴模型输出的 JSON（支持直接粘贴 ```json ... ``` 代码块）'
            className="font-mono text-caption"
          />
        </div>
      </div>
    </Modal>
  );
};

export default AiGenerateModal;
