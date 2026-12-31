import { Button, Space, Tooltip } from 'antd';
import {
  BranchesOutlined,
  DisconnectOutlined,
  LinkOutlined,
  PushpinOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  CARGO_PARAM_GROUPS,
  type CargoParamGroup,
  type CargoScheme,
} from '../../utils/cargoBox';

interface CargoInheritanceBarProps {
  scheme: CargoScheme;
  baseScheme: CargoScheme | null;
  childVariants: CargoScheme[];
  onSwitchToScheme: (schemeId: string) => void;
  onUpdateInheritance: (schemeId: string, nextGroups: CargoParamGroup[]) => void;
  onOpenDeriveVariant: () => void;
  onOpenBatchSync: () => void;
}

export function CargoInheritanceBar({
  scheme,
  baseScheme,
  childVariants,
  onSwitchToScheme,
  onUpdateInheritance,
  onOpenDeriveVariant,
  onOpenBatchSync,
}: CargoInheritanceBarProps) {
  const isVariant = Boolean(scheme.inheritance && baseScheme);
  const isBase = !isVariant && childVariants.length > 0;

  if (!isVariant && !isBase) return null;

  if (isVariant && baseScheme && scheme.inheritance) {
    const inheritedSet = new Set(scheme.inheritance.inheritedGroups);
    const toggleGroup = (g: CargoParamGroup) => {
      const next = inheritedSet.has(g)
        ? scheme.inheritance!.inheritedGroups.filter((item) => item !== g)
        : [...scheme.inheritance!.inheritedGroups, g];
      onUpdateInheritance(scheme.id, next);
    };

    return (
      <div className="cargo-inheritance-bar is-variant" role="status" aria-label="变体继承状态">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 font-medium text-brand whitespace-nowrap">
            <LinkOutlined />
            <span>继承自「{baseScheme.name}」</span>
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {CARGO_PARAM_GROUPS.map((g) => {
              const active = inheritedSet.has(g.key);
              return (
                <Tooltip
                  key={g.key}
                  title={
                    active
                      ? `当前随母本自动同步（${g.description}）；点击脱离继承改为独立修改`
                      : `当前本方案独立覆写（${g.description}）；点击恢复从母本继承并同步`
                  }
                >
                  <button
                    type="button"
                    aria-pressed={active}
                    className={`cargo-inheritance-chip ${active ? 'is-inherited' : 'is-override'}`}
                    onClick={() => toggleGroup(g.key)}
                  >
                    <span>{active ? '🔗' : '独立'}</span>
                    <span>{g.label}</span>
                  </button>
                </Tooltip>
              );
            })}
          </div>
        </div>

        <Space size={6} wrap>
          <Button size="small" onClick={() => onSwitchToScheme(baseScheme.id)}>
            切回母本
          </Button>
          <Button
            size="small"
            icon={<DisconnectOutlined />}
            onClick={() => onUpdateInheritance(scheme.id, [])}
          >
            全部脱离
          </Button>
        </Space>
      </div>
    );
  }

  return (
    <div className="cargo-inheritance-bar" role="status" aria-label="母本联动状态">
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <Tooltip
          title={`修改本母本参数将自动同步给：${childVariants.map((v) => v.name).join('、')}`}
        >
          <span className="inline-flex items-center gap-1.5 font-medium text-1 whitespace-nowrap">
            <PushpinOutlined className="text-brand" />
            <span>
              基准母本 · 已联动 <strong>{childVariants.length}</strong> 个变体
            </span>
          </span>
        </Tooltip>
        <span className="text-3 truncate">
          （{childVariants.map((v) => v.name).join(' / ')}）
        </span>
      </div>

      <Space size={6} wrap>
        <Button size="small" icon={<BranchesOutlined />} onClick={onOpenDeriveVariant}>
          派生变体
        </Button>
        <Button size="small" icon={<SyncOutlined />} onClick={onOpenBatchSync}>
          批量同步
        </Button>
      </Space>
    </div>
  );
}
