import { Button, Space, Tooltip } from 'antd';
import {
  BorderOutlined,
  CarOutlined,
  DeleteOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { getEntityCertaintySummary, type CargoScheme, type WallFace } from '../../utils/cargoBox';
import type { SelectedEntity } from './useCargoBoxState';

function StateBadges({ locked, uncertain }: { locked: number; uncertain: number }) {
  if (locked === 0 && uncertain === 0) return null;
  return (
    <span className="inline-flex items-center gap-0.5 shrink-0">
      {locked > 0 && <span className="cargo-locked-tag">锁{locked}</span>}
      {uncertain > 0 && <span className="cargo-uncertain-tag">待{uncertain}</span>}
    </span>
  );
}

const FACE_LABELS: Record<WallFace, string> = {
  right: '右侧面',
  left: '左侧面',
  rear: '尾部',
  front: '前面',
  roof: '顶面',
};

interface CargoObjectTreeProps {
  compact?: boolean;
  scheme: CargoScheme;
  selected: SelectedEntity;
  onSelect: (entity: SelectedEntity) => void;
  onAddDoor: () => void;
  onAddMember: () => void;
  onAddEnv: () => void;
  onToggleDoorHidden: (id: string) => void;
  onToggleMemberHidden: (id: string) => void;
  onDeleteDoor: (id: string) => void;
  onDeleteMember: (id: string) => void;
  onDeleteEnv: (id: string) => void;
}

export function CargoObjectTree({
  compact,
  scheme,
  selected,
  onSelect,
  onAddDoor,
  onAddMember,
  onAddEnv,
  onToggleDoorHidden,
  onToggleMemberHidden,
  onDeleteDoor,
  onDeleteMember,
  onDeleteEnv,
}: CargoObjectTreeProps) {
  const faces: WallFace[] = ['right', 'left', 'rear', 'front', 'roof'];

  return (
    <div className="cargo-box-panel is-left">
      <div className="cargo-box-panel-head">
        <span>对象树</span>
        {compact ? (
          <Button size="small" icon={<PlusOutlined />} onClick={onAddDoor}>新增门洞</Button>
        ) : (
          <Space size={2}>
            <Tooltip title="新增门洞">
              <Button size="small" type="text" icon={<PlusOutlined />} onClick={onAddDoor} />
            </Tooltip>
            <Tooltip title="新增内部构件">
              <Button size="small" type="text" icon={<BorderOutlined />} onClick={onAddMember} />
            </Tooltip>
          </Space>
        )}
      </div>
      <div className="cargo-box-panel-body space-y-3">
        <div>
          <div className="text-caption text-3 mb-1">主体与底盘</div>
          <div
            className={`cargo-box-tree-item ${selected?.kind === 'box' ? 'is-selected' : ''}`}
            onClick={() => onSelect({ kind: 'box' })}
          >
            <span className="flex items-center gap-1 min-w-0">
              <span>货箱本体</span>
              <StateBadges {...getEntityCertaintySummary(scheme, { kind: 'box' })} />
            </span>
            <span className="text-caption text-3">{scheme.box.driveMode === 'measured' ? '实测' : '联动'}</span>
          </div>
          <div
            className={`cargo-box-tree-item ${selected?.kind === 'chassis' ? 'is-selected' : ''}`}
            onClick={() => onSelect({ kind: 'chassis' })}
          >
            <span className="flex items-center gap-1 min-w-0">
              <CarOutlined />
              <span className="truncate">L 型底盘与标准框</span>
              <StateBadges {...getEntityCertaintySummary(scheme, { kind: 'chassis' })} />
            </span>
            <span className="text-caption text-3">{scheme.chassisPreview.enabled ? '已启用' : '关闭'}</span>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between text-caption text-3 mb-1">
            <span>门洞与门扇</span>
            <span>{scheme.doors.length}</span>
          </div>
          {faces.map((face) => {
            const list = scheme.doors.filter((d) => d.face === face);
            if (list.length === 0) return null;
            return (
              <div key={face} className="mb-1.5">
                <div className="text-caption text-3 px-1">{FACE_LABELS[face]}</div>
                {list.map((d) => (
                  <div
                    key={d.id}
                    className={`cargo-box-tree-item ${selected?.kind === 'door' && selected.id === d.id ? 'is-selected' : ''}`}
                    onClick={() => onSelect({ kind: 'door', id: d.id })}
                  >
                    <span className="flex items-center gap-1 min-w-0">
                      <span className="truncate">{d.code} · {d.label}</span>
                      <StateBadges {...getEntityCertaintySummary(scheme, { kind: 'door', id: d.id })} />
                    </span>
                    <Space size={0} onClick={(e) => e.stopPropagation()}>
                      <Button
                        size="small"
                        type="text"
                        icon={d.hidden ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                        onClick={() => onToggleDoorHidden(d.id)}
                      />
                      <Button
                        size="small"
                        type="text"
                        icon={<DeleteOutlined />}
                        onClick={() => onDeleteDoor(d.id)}
                      />
                    </Space>
                  </div>
                ))}
              </div>
            );
          })}
          {scheme.doors.length === 0 && (
            <div className="text-caption text-3 px-1">暂无门洞</div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between text-caption text-3 mb-1">
            <span>内部构件（隐藏不改测量）</span>
            <Button size="small" type="text" icon={<PlusOutlined />} onClick={onAddMember}>{compact && '新增构件'}</Button>
          </div>
          {scheme.members.map((m) => (
            <div
              key={m.id}
              className={`cargo-box-tree-item ${selected?.kind === 'member' && selected.id === m.id ? 'is-selected' : ''}`}
              onClick={() => onSelect({ kind: 'member', id: m.id })}
            >
              <span className="flex items-center gap-1 min-w-0">
                <span className="truncate">{m.label}</span>
                <StateBadges {...getEntityCertaintySummary(scheme, { kind: 'member', id: m.id })} />
              </span>
              <Space size={0} onClick={(e) => e.stopPropagation()}>
                <Tooltip title="隐藏仅影响视图，不改变测量与容积">
                  <Button
                    size="small"
                    type="text"
                    icon={m.hidden ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                    onClick={() => onToggleMemberHidden(m.id)}
                  />
                </Tooltip>
                <Button
                  size="small"
                  type="text"
                  icon={<DeleteOutlined />}
                  onClick={() => onDeleteMember(m.id)}
                />
              </Space>
            </div>
          ))}
          {scheme.members.length === 0 && (
            <div className="text-caption text-3 px-1">暂无内部构件</div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between text-caption text-3 mb-1">
            <span>作业参照物与障碍</span>
            <Button size="small" type="text" icon={<PlusOutlined />} onClick={onAddEnv}>{compact && '新增参照物'}</Button>
          </div>
          {scheme.envObjects.map((ev) => (
            <div
              key={ev.id}
              className={`cargo-box-tree-item ${selected?.kind === 'env' && selected.id === ev.id ? 'is-selected' : ''}`}
              onClick={() => onSelect({ kind: 'env', id: ev.id })}
            >
              <span className="flex items-center gap-1 min-w-0">
                <span className="truncate">{ev.label}</span>
                <StateBadges {...getEntityCertaintySummary(scheme, { kind: 'env', id: ev.id })} />
              </span>
              <Button
                size="small"
                type="text"
                icon={<DeleteOutlined />}
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteEnv(ev.id);
                }}
              />
            </div>
          ))}
          {scheme.envObjects.length === 0 && (
            <div className="text-caption text-3 px-1">暂无参照物/障碍</div>
          )}
        </div>
      </div>
    </div>
  );
}
