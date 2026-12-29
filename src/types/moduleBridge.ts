// ============================================================================
// VPW 跨模块传输载荷契约（VehicleDesigner <-> DynamicsSelection <-> TurningRadiusLab <-> BomCostLab <-> BatteryRangeLab <-> StructureProcessLab）
// 抽离至公共 types 目录，彻底避免顶层业务模块间的循环或反向依赖。
// ============================================================================

import type { VehicleParams } from '../components/VehicleDesigner/types';
import type { VehiclePhysicsParams } from '../components/DynamicsSelection/types';

export interface DynamicsTransferPayload {
  physics: Partial<VehiclePhysicsParams>;
  targetMaxSpeedKmh?: number;
  sourceLabel?: string;
  importedFieldLabels?: string[];
}

export interface DesignerTransferPayload {
  /** 合并模式：'full' 为全量同步（动力制动默认），'patch' 为局部字段回写（转弯半径专用，绝不覆盖动力/质量/感知参数） */
  mode?: 'full' | 'patch';
  patch: Partial<VehicleParams>;
  targetCurbWeightKg?: number;
  sourceLabel?: string;
  /** 局部回写时目标模块不支持的扩展字段说明（供 Toast 显性提示） */
  ignoredNotes?: string[];
}

export interface TurningTransferPayload {
  name?: string;
  wheelbaseM?: number;
  trackWidthM?: number;
  frontOverhangM?: number;
  rearOverhangM?: number;
  bodyWidthM?: number;
  tireWidthM?: number;
  maxSteerAngleDeg?: number;
  isFourWheelSteer?: boolean;
}

export interface BatteryTransferDeviceItem {
  /** 来源 BOM 行 ID（落盘为 `bom-${sourceLineId}` 以便再次同步时区分手填设备） */
  sourceLineId: string;
  name: string;
  subCategory?: string;
  /** 额定功率 W（与 DynamicsSelection 的 LvAccessoryDevice.ratedWatts 对齐） */
  ratedWatts: number;
  /** 占空比 0~1，默认 1.0 */
  dutyCycle?: number;
  workType?: 'continuous' | 'intermittent';
}

export interface BatteryTransferPayload {
  sourceLabel: string;
  /** 可选电池总电量（kWh） */
  batteryKwh?: number;
  /** 可选整备质量（kg） */
  curbWeightKg?: number;
  /** 低压/车载用电设备清单 */
  lvDevices: BatteryTransferDeviceItem[];
}

export interface ProcessGuideTransferPayload {
  /** 来源 BOM 项目 ID（用于回写 What-if 时校验存在性） */
  sourceProjectId?: string;
  /** 来源 BOM 明细行 ID（用于回写 What-if 时校验存在性） */
  sourceItemId?: string;
  /** 来源标签（展示给用户的上下文提示，如「P01 无人配送车 · 车顶主激光雷达罩」） */
  sourceLabel: string;
  /** 零件名称 */
  partName?: string;
  /** 所属一级子系统 */
  subsystem?: string;
  /** 单车用量（正整数，默认 1） */
  qtyPerVehicle?: number;
  /** 来源行计价模式：仅 unit 允许直接 override_item 覆盖单价，打包组行须走 delta_total 或拆包 */
  pricingMode?: 'unit' | 'package_master' | 'package_member';
  /** 来源行不含税单件报价（null 表示待核价，禁止隐式当作 0） */
  benchmarkQuotedPriceUntaxed?: number | null;
  /** 来源行不含税单件目标价（可在待核价时辅助预填手工基准价） */
  benchmarkTargetPriceUntaxed?: number | null;
  /** 可选指定跳转的 L4 安装图谱场景 ID */
  sceneId?: string;
  /** 零件角色（用于预填 ROI 决策器默认模板） */
  partRole?: 'enclosure' | 'bracket' | 'radome' | 'waterproof_box';
  /** 可选检索关键词 */
  keyword?: string;
}

/** 整车设计 / 车型资产 / 现场调研 / 货箱设计 -> 月台适配仿真单向传输载荷（永不回写原数据） */
export interface DockFitTransferPayload {
  sourceLabel: string;
  platformHeightMm?: number;
  cargoWidthMm?: number;
  overallWidthMm?: number;
  cargoLengthMm?: number;
  cargoHeightMm?: number;
  rearOverhangMm?: number;
  rearMinGroundClearanceMm?: number;
  wheelRadiusMm?: number;
  rearDoorClearWidthMm?: number;
  rearDoorType?: 'roller' | 'swing_270' | 'swing_180';
  doorThicknessMm?: number;
  doorOpenAngleDeg?: number;
  tailgateLengthMm?: number;
  tailgateWidthMm?: number;
  tailgateRatedLoadKg?: number;
  bayDockHeightMm?: number;
  bayOpeningWidthMm?: number;
  bayUnderClearanceDepthMm?: number;
  bayUnderClearanceHeightMm?: number;
  stationName?: string;
  bayCode?: string;
}

/** 整车设计 / 车型资产 -> 货箱设计单向传输载荷（永不回写原数据） */
export interface CargoBoxTransferPayload {
  sourceLabel: string;
  chassisOnly?: boolean;
  cargoInnerLengthMm?: number;
  cargoInnerWidthMm?: number;
  cargoInnerHeightMm?: number;
  cargoWallThicknessMm?: number;
  /** 内地板离地高（来自整车设计时 = platformHeight + cargoWallThickness） */
  floorHeightMm?: number;
  chassis?: {
    frontModuleLengthMm: number;
    frontModuleHeightMm: number;
    frontModuleWidthMm: number;
    cargoGapMm: number;
    platformHeightMm: number;
    platformLengthMm: number;
    platformWidthMm: number;
    wheelbaseMm: number;
    frontOverhangMm: number;
    wheelRadiusMm: number;
    wheelWidthMm: number;
    trackWidthMm: number;
    sourceLabel?: string;
  };
  standardEnvelope?: {
    lengthMm: number | null;
    widthMm: number | null;
    heightMm: number | null;
    sourceLabel?: string;
  };
}
