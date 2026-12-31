import { useMemo, useState } from 'react';
import { Button, Checkbox, Input, Modal, Select, Space } from 'antd';
import {
  CARGO_PARAM_GROUPS,
  DEFAULT_VARIANT_INHERITED_GROUPS,
  type CargoParamGroup,
  type CargoScheme,
} from '../../../utils/cargoBox';

interface CargoDeriveVariantModalProps {
  open: boolean;
  projectSchemes: CargoScheme[];
  defaultBaseSchemeId: string;
  onClose: () => void;
  onConfirm: (payload: {
    baseSchemeId: string;
    name: string;
    inheritedGroups: CargoParamGroup[];
    addToCompare: boolean;
  }) => void;
}

const DERIVE_PRESETS: Array<{
  id: string;
  label: string;
  inherited: CargoParamGroup[];
  suffix: string;
}> = [
  {
    id: 'doors',
    label: '只比门型（推荐）',
    inherited: ['box', 'chassis', 'members', 'env'],
    suffix: '门型变体',
  },
  {
    id: 'members',
    label: '只比内部构件',
    inherited: ['box', 'chassis', 'doors', 'env'],
    suffix: '构件变体',
  },
  {
    id: 'box',
    label: '只比箱体尺寸',
    inherited: ['chassis', 'members', 'doors', 'env'],
    suffix: '尺寸变体',
  },
];

export function CargoDeriveVariantModal({
  open,
  projectSchemes,
  defaultBaseSchemeId,
  onClose,
  onConfirm,
}: CargoDeriveVariantModalProps) {
  const [baseSchemeId, setBaseSchemeId] = useState(defaultBaseSchemeId);
  const [inheritedGroups, setInheritedGroups] = useState<CargoParamGroup[]>(
    DEFAULT_VARIANT_INHERITED_GROUPS,
  );
  const [addToCompare, setAddToCompare] = useState(true);

  const selectedBase = useMemo(
    () => projectSchemes.find((s) => s.id === baseSchemeId) ?? projectSchemes[0],
    [projectSchemes, baseSchemeId],
  );

  const [name, setName] = useState(() =>
    selectedBase ? `${selectedBase.name} · 门型变体` : '对比变体',
  );

  const applyPreset = (preset: (typeof DERIVE_PRESETS)[number]) => {
    setInheritedGroups(preset.inherited);
    if (selectedBase) {
      setName(`${selectedBase.name} · ${preset.suffix}`);
    }
  };

  const handleSubmit = () => {
    if (!selectedBase) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    onConfirm({
      baseSchemeId: selectedBase.id,
      name: trimmed,
      inheritedGroups,
      addToCompare,
    });
    onClose();
  };

  return (
    <Modal
      open={open}
      title="派生对比变体（母本继承）"
      okText="创建变体"
      cancelText="取消"
      okButtonProps={{ disabled: !selectedBase || !name.trim() }}
      onOk={handleSubmit}
      onCancel={onClose}
      destroyOnHidden
      width={520}
    >
      <div className="flex flex-col gap-3 py-1">
        <div className="flex flex-col gap-1">
          <span className="text-caption font-medium text-2">基准母本（同项目）</span>
          <Select
            aria-label="基准母本"
            value={selectedBase?.id}
            onChange={(val) => {
              setBaseSchemeId(val);
              const hit = projectSchemes.find((s) => s.id === val);
              if (hit) setName(`${hit.name} · 门型变体`);
            }}
            options={projectSchemes.map((s) => ({
              label: s.inheritance ? `${s.name}（将继承其根母本）` : s.name,
              value: s.id,
            }))}
          />
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-caption font-medium text-2">变体名称</span>
          <Input
            aria-label="变体名称"
            value={name}
            placeholder="如：对开门对比 / 单侧滑门版"
            onChange={(e) => setName(e.target.value)}
            onPressEnter={handleSubmit}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-caption font-medium text-2">快捷变量预设</span>
          <Space size={6} wrap>
            {DERIVE_PRESETS.map((preset) => (
              <Button key={preset.id} size="small" onClick={() => applyPreset(preset)}>
                {preset.label}
              </Button>
            ))}
          </Space>
        </div>

        <div className="flex flex-col gap-1.5 rounded-md border border-line bg-surface-2 p-2.5">
          <span className="text-caption font-medium text-2">
            勾选要「继承母本」的模块（未勾选模块将由本变体独立维护）：
          </span>
          <div className="flex flex-col gap-1.5">
            {CARGO_PARAM_GROUPS.map((g) => {
              const checked = inheritedGroups.includes(g.key);
              return (
                <Checkbox
                  key={g.key}
                  checked={checked}
                  onChange={(e) =>
                    setInheritedGroups((prev) =>
                      e.target.checked
                        ? [...prev, g.key]
                        : prev.filter((item) => item !== g.key),
                    )
                  }
                >
                  <span className="text-caption font-medium text-1">{g.label}</span>
                  <span className="text-caption text-3 ml-1.5">{g.description}</span>
                </Checkbox>
              );
            })}
          </div>
        </div>

        <Checkbox checked={addToCompare} onChange={(e) => setAddToCompare(e.target.checked)}>
          <span className="text-caption text-1">创建后同时加入「对比」列表（最多 3 个）</span>
        </Checkbox>
      </div>
    </Modal>
  );
}
