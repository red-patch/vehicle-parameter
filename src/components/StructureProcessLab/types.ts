// ============================================================================
// VPW Phase 2「结构工艺」核心数据模型（EGM 5 轮收敛定稿 §4.1–§4.3 & §3.5.3）
// 严格兼容 TypeScript 5.9 (strict + verbatimModuleSyntax + erasableSyntaxOnly)
// ============================================================================

export type MountingSceneCategory = 'sensor' | 'power_ecu' | 'sealing' | 'enclosure';

export type MountingSceneId =
  | 'roof_lidar_pod'
  | 'blind_spot_bracket'
  | 'chassis_ecu_hv_box'
  | 'harness_ip67_sealing'
  | 'enclosure_joints_cte'
  | 'quick_access_door';

export interface MountingGuideScene {
  id: MountingSceneId;
  title: string;
  subtitle: string;
  category: MountingSceneCategory;
  ipRating?: string;
  principles: [string, string, string];
  recommendedMaterials: string[];
  recommendedProcesses: string[];
  typicalFasteners: string[];
  pitfalls: string[];
  reviewQuestions: [string, string, string, string, string];
  /** 关联 ROI 决策器默认零件角色 */
  defaultPartRole: PartRole;
}

// ============================================================================
// 视图 ②：材质 × 工艺 × 开模 ROI 决策器
// ============================================================================

export type PartRole = 'enclosure' | 'bracket' | 'radome' | 'waterproof_box';

export type DesignMaturity = 'concept' | 'frozen_proto' | 'mp_frozen';

export type ProcessId =
  | 'print_3d'
  | 'silicone_vacuum'
  | 'thermoform'
  | 'cnc_machining'
  | 'sheet_metal'
  | 'injection_soft_al'
  | 'injection_p20'
  | 'injection_hard_h13'
  | 'die_casting_al';

export interface MaterialSpec {
  id: string;
  name: string;
  category: 'plastic' | 'composite' | 'metal';
  /** 是否允许用于 77GHz 毫米波雷达罩（透波硬约束） */
  radar77GHzSafe: boolean;
  /** 相对介电常数参考（仅透波塑料有意义） */
  dielectricConstant?: string;
  densityDesc: string;
  outdoorUvRating: '高' | '中' | '低';
  heatDeflectionDesc: string;
  notes: string;
}

export interface ProcessPreset {
  id: ProcessId;
  name: string;
  category: 'additive' | 'subtractive' | 'forming' | 'molding';
  supportedRoles: PartRole[];
  /** 是否需要硬模/软模（concept 阶段触发强拦截） */
  requiresHardTooling: boolean;
  /** 典型交付周期（天）[最短, 最长] */
  leadTimeDays: [number, number];
  /** 默认单件加工费（不含税，元） */
  defaultPartCost: number;
  /** 默认后处理费（不含税，元：喷漆/阳极/丝印/打磨） */
  defaultPostCost: number;
  /** 默认单批换线/装夹费（不含税，元） */
  defaultSetupCost: number;
  /** 默认基准模具费（不含税，元；0 表示无专用模具） */
  defaultMoldCost: number;
  /** 默认模具额定寿命（件）；无模工艺为 0 */
  defaultMoldLifeShots: number;
  /** 默认检具/夹具费（不含税，元） */
  defaultFixtureCost: number;
  /** 默认改模预备费（不含税，元） */
  defaultModCost: number;
  /** 适用批量描述 */
  sweetSpotDesc: string;
  /** 适用材料 ID 列表 */
  compatibleMaterialIds: string[];
  summary: string;
}

export interface ProcessCostOverride {
  partCost?: number;
  postCost?: number;
  setupCost?: number;
  moldCost?: number;
  moldLifeShots?: number;
  fixtureCost?: number;
  modCost?: number;
  complexityFactor?: number;
}

export interface ProcessRoiInput {
  partRole: PartRole;
  /** 规划整车台数（>= 1） */
  vehicleCount: number;
  /** 单车该零件件数（>= 1），零件总需求 N = vehicleCount * qtyPerVehicle */
  qtyPerVehicle: number;
  /** 单次投产批量 N_batch（默认等于 N，>= 1） */
  batchSize?: number;
  /** 复杂系数 k_complex（>= 1，默认 1） */
  complexityFactor?: number;
  /** 期望交付窗口（天） */
  deliveryWindowDays: number;
  /** 设计成熟度 */
  designMaturity: DesignMaturity;
  /** 77GHz 毫米波透波硬约束 */
  radarTransparent: boolean;
  /** 户外耐候/抗 UV 需求 */
  outdoorUv: boolean;
  /** 高防护/防水密封需求 */
  ip67Required: boolean;
  /** 针对特定工艺的参数覆盖（全部为不含税口径） */
  overrides?: Partial<Record<ProcessId, ProcessCostOverride>>;
}

export interface ProcessUnitCostBreakdown {
  /** 总零件需求量 N = vehicleCount * qtyPerVehicle */
  totalPartVolume: number;
  /** 单件加工费 c_part */
  partCost: number;
  /** 后处理费 c_post */
  postCost: number;
  /** 分摊后的单件换线/装夹费 */
  setupPerUnit: number;
  /** 模具总投入（含复杂系数与翻模次数） */
  moldTotalAmortized: number;
  /** 翻模/模具套数（无模为 0） */
  moldSetsCount: number;
  /** 分摊后的单件模具费 */
  moldPerUnit: number;
  /** 分摊后的单件检具与改模费 (C_fixture + C_mod) / N */
  fixtureAndModPerUnit: number;
  /** 不含税全生命周期单件总成本 */
  unitTotalCostUntaxed: number;
  /** 整个项目周期总成本（不含税 = unitTotalCost * N） */
  lifecycleTotalCostUntaxed: number;
}

export interface ProcessRoiEvaluationItem {
  preset: ProcessPreset;
  breakdown: ProcessUnitCostBreakdown;
  recommendedMaterials: MaterialSpec[];
  excludedMaterialsNote?: string;
  /** 交付周期是否超窗 */
  exceedsDeliveryWindow: boolean;
  /** 概念阶段硬模拦截预警 */
  conceptHardToolingBlocked: boolean;
  /** 是否被降权（存在红灯约束） */
  demoted: boolean;
  warnings: string[];
  validationError?: string;
}

export interface ProcessRoiResult {
  totalPartVolume: number;
  items: ProcessRoiEvaluationItem[];
  recommendedProcessId: ProcessId | null;
  radarGuidance: string[] | null;
  /** 跨批量盈亏平衡曲线采样点 */
  volumeCurve: Array<{
    volume: number;
    costs: Partial<Record<ProcessId, number>>;
  }>;
}

// ============================================================================
// 视图 ③：标准件与连接防错库
// ============================================================================

export type VibrationLevel = 'static_low' | 'body_medium' | 'chassis_high';
export type ServiceFrequency = 'once' | 'periodic' | 'frequent';
export type TemperatureClass = 'ambient' | 'warm' | 'high';
export type LoadClass = 'non_structural' | 'secondary' | 'structural';
export type EnvironmentClass = 'indoor_dry' | 'outdoor_rain' | 'salt_spray';
export type FastenerMaterialPair =
  | 'carbon_steel_dacromet_on_steel'
  | 'carbon_steel_dacromet_on_al'
  | 'ss304_on_ss304'
  | 'ss316_on_ss316'
  | 'ss304_on_al'
  | 'ss316_on_al'
  | 'carbon_steel_on_plastic_insert';

export interface FastenerAdvisorInput {
  vibration: VibrationLevel;
  serviceFrequency: ServiceFrequency;
  tempClass: TemperatureClass;
  loadClass: LoadClass;
  environment: EnvironmentClass;
  materialPair: FastenerMaterialPair;
  /** 铝件/喷漆件表面（用于提示锯齿法兰防啃伤防腐层） */
  paintedOrSoftSurface?: boolean;
}

export interface FastenerRuleAlert {
  id: string;
  severity: 'danger' | 'warning' | 'info';
  title: string;
  detail: string;
  mitigation: string;
}

export interface FastenerAdvisorResult {
  recommendedAntiLoose: string[];
  forbiddenItems: string[];
  recommendedSpec: string;
  alerts: FastenerRuleAlert[];
}

export type StandardPartCategory =
  | 'bolt'
  | 'nut'
  | 'washer'
  | 'insert'
  | 'gasket_seal'
  | 'vent_valve'
  | 'cable_gland';

export interface StandardPartWhitelistItem {
  id: string;
  category: StandardPartCategory;
  name: string;
  standardNo: string;
  sizeSpec: string;
  materialGrade: string;
  surfaceFinish: string;
  torqueNm?: string;
  typicalUse: string;
  /** 是否属于禁止项警示条（默认 false 表示优选白名单） */
  forbidden?: boolean;
  remark?: string;
  updatedAt: string;
}

export interface WhitelistWorkspaceState {
  schemaVersion: 1;
  payloadType: 'vpw-process-whitelist';
  items: StandardPartWhitelistItem[];
}
