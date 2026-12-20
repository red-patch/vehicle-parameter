import React, { useState } from 'react';
import { Button, Popover } from 'antd';
import { CheckOutlined, DownOutlined } from '@ant-design/icons';

export interface PresetTemplateItem {
  id: string;
  name: string;
  /** 核心规格短标签（如 ['2.8t', '30 kWh', 'Cd 0.55']） */
  specs: string[];
  /** 一句话适用场景 */
  description: string;
}

export interface PresetTemplateTriggerProps {
  /** 当前展示前缀（如 '示例' / '已同步' / '路面'） */
  prefixLabel?: string;
  /** 当前展示主名称 */
  activeLabel: string;
  /** 面板标题 */
  panelTitle: string;
  /** 模板选项列表 */
  items: PresetTemplateItem[];
  /** 当前选中的模板 ID（若为自定义/外部同步则可为 null） */
  activeId: string | null;
  /** 底部透明提示：说明套用模板会覆盖哪些参数 */
  overwriteNotice: string;
  onSelect: (id: string) => void;
}

/**
 * 统一「示例模板库」选择器（1A 方案）：
 * 替代窄宽度、容易截断文案的纯 Select，完整展示规格摘要、适用场景与覆盖范围提示。
 */
const PresetTemplateTrigger: React.FC<PresetTemplateTriggerProps> = ({
  prefixLabel,
  activeLabel,
  panelTitle,
  items,
  activeId,
  overwriteNotice,
  onSelect,
}) => {
  const [open, setOpen] = useState(false);

  const content = (
    <div className="w-[336px] flex flex-col gap-1.5">
      <div className="flex flex-col gap-1 max-h-[320px] overflow-y-auto pr-0.5">
        {items.map((item) => {
          const isSelected = activeId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelect(item.id);
                setOpen(false);
              }}
              className={`vp-pressable text-left rounded-md border px-2.5 py-2 flex flex-col gap-1 transition-colors ${
                isSelected
                  ? 'bg-brand-weak border-brand'
                  : 'surface-container border-default hover:bg-[var(--surface-hover)]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={`text-body font-medium ${isSelected ? 'text-brand' : 'text-1'}`}>
                  {item.name}
                </span>
                {isSelected && <CheckOutlined className="text-brand text-caption shrink-0" />}
              </div>
              {item.specs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  {item.specs.map((spec) => (
                    <span
                      key={spec}
                      className="px-1.5 py-0.5 rounded surface-inset text-caption text-2 tabular-nums"
                    >
                      {spec}
                    </span>
                  ))}
                </div>
              )}
              <span className="text-caption text-3 leading-snug">{item.description}</span>
            </button>
          );
        })}
      </div>
      <div className="pt-1.5 border-t border-default text-caption text-3 leading-snug">
        {overwriteNotice}
      </div>
    </div>
  );

  return (
    <Popover
      trigger={['click']}
      placement="bottomLeft"
      open={open}
      onOpenChange={setOpen}
      title={<span className="text-body font-medium text-1">{panelTitle}</span>}
      content={content}
    >
      <Button size="small" className="max-w-[260px]">
        <span className="inline-flex items-center gap-1.5 min-w-0">
          {prefixLabel && (
            <span className="px-1 py-0.5 rounded surface-inset text-caption text-3 leading-none shrink-0">
              {prefixLabel}
            </span>
          )}
          <span className="truncate text-1">{activeLabel}</span>
          <DownOutlined
            className={`vp-caret text-[11px] text-3 shrink-0 ${open ? 'rotate-180' : ''}`}
          />
        </span>
      </Button>
    </Popover>
  );
};

export default PresetTemplateTrigger;
