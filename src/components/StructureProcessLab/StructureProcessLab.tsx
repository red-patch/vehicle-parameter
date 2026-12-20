// ============================================================================
// VPW Phase 2「结构工艺」主入口（StructureProcessLab）
// - 3 大子视图：L4 安装结构图谱 / 材质×工艺×开模 ROI / 标准件防错库
// - 一次性消费 pendingProcessGuideTransfer（来自整车 BOM 台账「工艺评估」）
// ============================================================================

import React, { useEffect, useState } from 'react';
import { Segmented, message } from 'antd';
import { useVehicleStore } from '../../store/vehicleStore';
import type { ProcessGuideTransferPayload } from '../../types/moduleBridge';
import MountingAtlasView from './MountingAtlasView';
import ProcessRoiView from './ProcessRoiView';
import FastenerLibraryView from './FastenerLibraryView';
import type { MountingSceneId, PartRole } from './types';

type SubViewKey = 'atlas' | 'roi' | 'fastener';

interface StructureProcessLabProps {
  active?: boolean;
  onJumpToBom?: () => void;
}

const VALID_SCENE_IDS: readonly MountingSceneId[] = [
  'roof_lidar_pod',
  'blind_spot_bracket',
  'chassis_ecu_hv_box',
  'harness_ip67_sealing',
  'enclosure_joints_cte',
  'quick_access_door',
];

function inferPartRoleFromText(text?: string): PartRole {
  const s = (text ?? '').toLowerCase();
  if (s.includes('毫米波') || s.includes('雷达罩') || s.includes('77g') || s.includes('radome')) {
    return 'radome';
  }
  if (s.includes('域控') || s.includes('高压盒') || s.includes('配电') || s.includes('ecu') || s.includes('防水盒')) {
    return 'waterproof_box';
  }
  if (s.includes('支架') || s.includes('护框') || s.includes('托架') || s.includes('骨架')) {
    return 'bracket';
  }
  return 'enclosure';
}

const StructureProcessLab: React.FC<StructureProcessLabProps> = ({ onJumpToBom }) => {
  const pendingTransfer = useVehicleStore((s) => s.pendingProcessGuideTransfer);
  const setPendingTransfer = useVehicleStore((s) => s.setPendingProcessGuideTransfer);

  const [subView, setSubView] = useState<SubViewKey>('atlas');
  const [selectedSceneId, setSelectedSceneId] = useState<MountingSceneId>('roof_lidar_pod');
  const [roiRole, setRoiRole] = useState<PartRole>('enclosure');
  const [bomContext, setBomContext] = useState<ProcessGuideTransferPayload | null>(null);

  // 消费来自「整车 BOM」的一次性跳转信号（consume-once 并清空 store）
  useEffect(() => {
    if (!pendingTransfer) return;
    const payload = pendingTransfer;
    setPendingTransfer(null);

    const inferredRole =
      payload.partRole ?? inferPartRoleFromText(`${payload.subsystem ?? ''} ${payload.partName ?? ''}`);

    queueMicrotask(() => {
      setBomContext(payload);
      setRoiRole(inferredRole);
      if (payload.sceneId && VALID_SCENE_IDS.includes(payload.sceneId as MountingSceneId)) {
        setSelectedSceneId(payload.sceneId as MountingSceneId);
        setSubView('atlas');
      } else {
        setSubView('roi');
      }
      message.info(`已载入「${payload.sourceLabel}」进行结构工艺与开模 ROI 评估`);
    });
  }, [pendingTransfer, setPendingTransfer]);

  return (
    <div className="h-full min-h-0 flex flex-col gap-3">
      {/* 顶部子视图切换条 */}
      <div className="rounded-lg border border-default surface-container px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <Segmented
          value={subView}
          onChange={(v) => setSubView(v as SubViewKey)}
          options={[
            { label: 'L4 安装结构图谱', value: 'atlas' },
            { label: '材质 × 工艺 × 开模 ROI', value: 'roi' },
            { label: '标准件与连接防错库', value: 'fastener' },
          ]}
        />
        <span className="hidden md:inline text-caption text-3">
          L4 无人车结构设计图谱 · 全生命周期开模测算 · 防松/防腐蚀防错决策
        </span>
      </div>

      {/* 主内容区 */}
      <div className="flex-1 min-h-0">
        {subView === 'atlas' && (
          <MountingAtlasView
            selectedSceneId={selectedSceneId}
            onSelectScene={setSelectedSceneId}
            onLaunchRoiWithRole={(role, sceneTitle) => {
              setRoiRole(role);
              setSubView('roi');
              message.info(`已按「${sceneTitle}」预置开模 ROI 测算模板`);
            }}
          />
        )}

        {subView === 'roi' && (
          <ProcessRoiView
            initialPartRole={roiRole}
            bomContext={bomContext}
            onClearBomContext={() => setBomContext(null)}
            onJumpToBomSandbox={onJumpToBom}
          />
        )}

        {subView === 'fastener' && <FastenerLibraryView />}
      </div>
    </div>
  );
};

export default StructureProcessLab;
