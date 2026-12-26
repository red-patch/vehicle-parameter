import { useState } from 'react';
import { Button, Input, Modal, message } from 'antd';
import type { DockFitScenario } from '../../utils/dockFit/types';
import { formatSheet, parseSheet } from '../../utils/dockFit/parameterSheet';

export function ParameterPasteModal({
  scenario,
  open,
  initialText = '',
  onClose,
  onApply,
}: {
  scenario: DockFitScenario;
  open: boolean;
  initialText?: string;
  onClose: () => void;
  onApply: (s: DockFitScenario) => void;
}) {
  const [draft, setDraft] = useState<string>(initialText);
  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) setDraft(initialText);
  }

  const { errors, changes, next } = parseSheet(scenario, draft);

  const apply = () => {
    if (errors.length || !changes.length) return;
    onApply(next);
    onClose();
    message.success('已应用 ' + changes.length + ' 项修改');
  };

  return (
    <Modal
      title="粘贴参数"
      open={open}
      width={720}
      onCancel={onClose}
      onOk={apply}
      okText={changes.length && !errors.length ? '应用 ' + changes.length + ' 项修改' : '应用修改'}
      okButtonProps={{ disabled: !!errors.length || !changes.length }}
      destroyOnHidden
    >
      <div className="flex items-center justify-between gap-2 mb-2 text-2">
        <span>整份清单或只贴改动行，未列出的参数保持原值。</span>
        <Button size="small" disabled={!!draft} onClick={() => setDraft(formatSheet(scenario))}>
          填入当前清单
        </Button>
      </div>
      <Input.TextArea
        autoFocus
        aria-label="参数清单"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        style={{ height: 'min(34vh, 300px)', fontSize: 'var(--fs-caption)', lineHeight: 1.7 }}
        placeholder={'月台高度 = 1.3 m [实测]\n主板退距 = 250 mm\n主板坡角 = -6.5°'}
      />
      <div
        className="mt-3 rounded-md border border-default px-3 py-2 overflow-auto"
        style={{ background: 'var(--surface-2)', maxHeight: '22vh', overflowWrap: 'anywhere' }}
        aria-live="polite"
      >
        <div className="font-medium mb-1">
          {errors.length
            ? '请先修正 ' + errors.length + ' 处输入'
            : changes.length
              ? '修改预览'
              : draft.trim()
                ? '没有参数变化'
                : '修改预览'}
        </div>
        {errors.length || changes.length ? (
          (errors.length ? errors : changes).map((line, i) => (
            <div key={i} className="text-2 py-0.5">
              {line}
            </div>
          ))
        ) : (
          <div className="text-2">长度支持 mm、cm、m，角度用 °。修改数值后请核对实测或估算标记。</div>
        )}
      </div>
    </Modal>
  );
}

export default ParameterPasteModal;
