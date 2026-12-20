// ============================================================================
// VPW Phase 2「结构工艺」L4 典型安装结构图谱 CAD 工程剖面图（全 6 场景出版级）
// 统一采用 92% 单色墨线（Ink & Graphite）+ 单一焦点信号色 + 双向悬停联动语言
// ============================================================================

import React from 'react';
import type { MountingSceneId } from '../types';
import BlindSpotBracketBlueprint from './BlindSpotBracketBlueprint';
import ChassisEcuBoxBlueprint from './ChassisEcuBoxBlueprint';
import EnclosureCteBlueprint from './EnclosureCteBlueprint';
import HarnessIp67Blueprint from './HarnessIp67Blueprint';
import QuickAccessDoorBlueprint from './QuickAccessDoorBlueprint';
import RoofLidarBlueprint from './RoofLidarBlueprint';

interface MountingDiagramProps {
  sceneId: MountingSceneId;
  activeFocus?: number | null;
  onHoverFocus?: (index: number | null) => void;
}

const MountingDiagram: React.FC<MountingDiagramProps> = ({
  sceneId,
  activeFocus = null,
  onHoverFocus,
}) => {
  switch (sceneId) {
    // 1. 车顶主激光雷达 / 组合感知吊舱（SECTION A-A）
    case 'roof_lidar_pod':
      return <RoofLidarBlueprint activeFocus={activeFocus} onHoverFocus={onHoverFocus} />;

    // 2. 车身补盲雷达 / 相机支架与防碰护框（SECTION B-B）
    case 'blind_spot_bracket':
      return <BlindSpotBracketBlueprint activeFocus={activeFocus} onHoverFocus={onHoverFocus} />;

    // 3. 底盘域控 / 高压盒舱内安装（SECTION C-C）
    case 'chassis_ecu_hv_box':
      return <ChassisEcuBoxBlueprint activeFocus={activeFocus} onHoverFocus={onHoverFocus} />;

    // 4. 户外线束过孔与 IP67 防水密封设计（DETAIL D1 / D2）
    case 'harness_ip67_sealing':
      return <HarnessIp67Blueprint activeFocus={activeFocus} onHoverFocus={onHoverFocus} />;

    // 5. 外壳与结构件连接 + CTE 热膨胀补偿（PLAN & SEC. E）
    case 'enclosure_joints_cte':
      return <EnclosureCteBlueprint activeFocus={activeFocus} onHoverFocus={onHoverFocus} />;

    // 6. 快拆检修舱门与锁止结构（ELEV. & SEC. F）
    case 'quick_access_door':
      return <QuickAccessDoorBlueprint activeFocus={activeFocus} onHoverFocus={onHoverFocus} />;
  }
};

export default MountingDiagram;
