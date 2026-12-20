// ============================================================================
// VPW Phase 2「结构工艺」材质 × 工艺 × 开模 ROI 纯函数计算引擎
// 严格遵循 EGM 定稿公式（§4.2 & §3.5.3）：
//   unitTotalCost(N) = c_part + c_post
//                    + (C_setup * Math.ceil(N / N_batch)) / N
//                    + C_mold_amort(N) / N
//                    + (C_fixture + C_mod) / N
// 所有成本默认不含税（元），提供含税一键去税（默认 13%）辅助函数。
// ============================================================================

import type { WhatIfAction } from '../../BomCostLab/types';
import { round2 } from '../../BomCostLab/engine/bomEngine';
import type {
  MaterialSpec,
  PartRole,
  ProcessCostOverride,
  ProcessId,
  ProcessPreset,
  ProcessRoiEvaluationItem,
  ProcessRoiInput,
  ProcessRoiResult,
  ProcessUnitCostBreakdown,
} from '../types';

export const MATERIAL_CATALOG: readonly MaterialSpec[] = [
  {
    id: 'asa',
    name: 'ASA（耐候工程塑料）',
    category: 'plastic',
    radar77GHzSafe: true,
    dielectricConstant: 'εr ≈ 2.8–3.2',
    densityDesc: '1.07 g/cm³',
    outdoorUvRating: '高',
    heatDeflectionDesc: '85–95 °C',
    notes: '户外车顶罩/雷达罩首选，抗 UV 不黄变，77GHz 低损耗透波。',
  },
  {
    id: 'pc_radome',
    name: 'PC（雷达级透波聚碳酸酯）',
    category: 'plastic',
    radar77GHzSafe: true,
    dielectricConstant: 'εr ≈ 2.7–2.9',
    densityDesc: '1.20 g/cm³',
    outdoorUvRating: '中',
    heatDeflectionDesc: '125–135 °C',
    notes: '抗冲击强，户外使用需配抗 UV 牌号或表面抗 UV 涂层（不可用金属漆）。',
  },
  {
    id: 'pbt_radome',
    name: 'PBT（未增强透波级）',
    category: 'plastic',
    radar77GHzSafe: true,
    dielectricConstant: 'εr ≈ 3.0–3.2',
    densityDesc: '1.31 g/cm³',
    outdoorUvRating: '中',
    heatDeflectionDesc: '110–130 °C',
    notes: '尺寸稳定、耐化学腐蚀，适合高集成雷达前罩。',
  },
  {
    id: 'pp_radome',
    name: 'PP（改性耐候透波级）',
    category: 'plastic',
    radar77GHzSafe: true,
    dielectricConstant: 'εr ≈ 2.2–2.4',
    densityDesc: '0.91 g/cm³',
    outdoorUvRating: '中',
    heatDeflectionDesc: '80–95 °C',
    notes: '极低介电损耗、成本低，大罩壳需注意热膨胀系数较高。',
  },
  {
    id: 'abs_pc',
    name: 'PC+ABS（阻燃户外级）',
    category: 'plastic',
    radar77GHzSafe: false,
    densityDesc: '1.15 g/cm³',
    outdoorUvRating: '中',
    heatDeflectionDesc: '100–110 °C',
    notes: '综合力学与外观优秀，适合非透波外壳、检修门与控制盒。',
  },
  {
    id: 'pa66_gf30',
    name: 'PA66+GF30（30% 玻纤增强尼龙）',
    category: 'composite',
    radar77GHzSafe: false,
    densityDesc: '1.36 g/cm³',
    outdoorUvRating: '中',
    heatDeflectionDesc: '240 °C',
    notes: '高刚度耐温，适合非透波支架与连接器壳体；玻纤严重衰减 77GHz 雷达波，禁用于雷达罩。',
  },
  {
    id: 'cfrp',
    name: '碳纤维复合材料（CFRP）',
    category: 'composite',
    radar77GHzSafe: false,
    densityDesc: '1.55 g/cm³',
    outdoorUvRating: '高',
    heatDeflectionDesc: '150 °C+',
    notes: '极高比刚度，但具导电性完全屏蔽 77GHz 电磁波，禁用于雷达罩。',
  },
  {
    id: 'al_6061',
    name: '6061-T6 铝合金',
    category: 'metal',
    radar77GHzSafe: false,
    densityDesc: '2.70 g/cm³',
    outdoorUvRating: '高',
    heatDeflectionDesc: '金属结构',
    notes: 'CNC 传感器精密支架、散热底板首选，需硬质阳极氧化防盐雾。',
  },
  {
    id: 'al_5052',
    name: '5052 铝板（钣金）',
    category: 'metal',
    radar77GHzSafe: false,
    densityDesc: '2.68 g/cm³',
    outdoorUvRating: '高',
    heatDeflectionDesc: '金属结构',
    notes: '折弯成形性好、耐腐蚀，适合底盘防护罩、舱门与安装支架。',
  },
  {
    id: 'adc12',
    name: 'ADC12 压铸铝合金',
    category: 'metal',
    radar77GHzSafe: false,
    densityDesc: '2.74 g/cm³',
    outdoorUvRating: '高',
    heatDeflectionDesc: '金属结构',
    notes: '大批量 IP67 域控/高压盒壳体与一体散热筋压铸首选。',
  },
  {
    id: 'q235_sheet',
    name: 'Q235 / DC01 镀锌钢板',
    category: 'metal',
    radar77GHzSafe: false,
    densityDesc: '7.85 g/cm³',
    outdoorUvRating: '中',
    heatDeflectionDesc: '金属结构',
    notes: '底盘重载支架低成本方案，户外必须电泳+喷粉防腐。',
  },
];

export const PROCESS_PRESETS: readonly ProcessPreset[] = [
  {
    id: 'print_3d',
    name: '工业级 3D 打印（SLS / SLA）',
    category: 'additive',
    supportedRoles: ['enclosure', 'bracket', 'radome', 'waterproof_box'],
    requiresHardTooling: false,
    leadTimeDays: [3, 5],
    defaultPartCost: 420,
    defaultPostCost: 110,
    defaultSetupCost: 150,
    defaultMoldCost: 0,
    defaultMoldLifeShots: 0,
    defaultFixtureCost: 0,
    defaultModCost: 0,
    sweetSpotDesc: '1–15 件 · 快速验证与频繁改版',
    compatibleMaterialIds: ['asa', 'pc_radome', 'abs_pc', 'pa66_gf30'],
    summary: '零开模、3–5 天极速交付，适合概念样车与造型验证；大批量单价高且层间密封性弱。',
  },
  {
    id: 'silicone_vacuum',
    name: '硅胶复模（真空浇注）',
    category: 'forming',
    supportedRoles: ['enclosure', 'radome', 'waterproof_box'],
    requiresHardTooling: false,
    leadTimeDays: [10, 20],
    defaultPartCost: 260,
    defaultPostCost: 85,
    defaultSetupCost: 300,
    defaultMoldCost: 3200,
    defaultMoldLifeShots: 20,
    defaultFixtureCost: 600,
    defaultModCost: 400,
    sweetSpotDesc: '10–60 件 · 每套硅胶模寿命约 20 件',
    compatibleMaterialIds: ['asa', 'pc_radome', 'abs_pc'],
    summary: '外观接近注塑，但硅胶模单套寿命仅约 20 件，超量需阶梯翻模（检具与改模费不随翻模倍增）。',
  },
  {
    id: 'thermoform',
    name: '厚片吸塑 / 滚塑（大罩壳）',
    category: 'forming',
    supportedRoles: ['enclosure', 'radome'],
    requiresHardTooling: false,
    leadTimeDays: [10, 20],
    defaultPartCost: 185,
    defaultPostCost: 75,
    defaultSetupCost: 600,
    defaultMoldCost: 16000,
    defaultMoldLifeShots: 5000,
    defaultFixtureCost: 2500,
    defaultModCost: 1500,
    sweetSpotDesc: '30–800 件 · 车顶大型覆盖件高性价比',
    compatibleMaterialIds: ['asa', 'pc_radome', 'pp_radome', 'abs_pc'],
    summary: '大尺寸外罩开模费远低于注塑，但内侧无法直接成型复杂卡扣与加强筋，需二次胶接/机加。',
  },
  {
    id: 'cnc_machining',
    name: 'CNC 精密机加工',
    category: 'subtractive',
    supportedRoles: ['bracket', 'waterproof_box', 'enclosure'],
    requiresHardTooling: false,
    leadTimeDays: [7, 15],
    defaultPartCost: 360,
    defaultPostCost: 65,
    defaultSetupCost: 500,
    defaultMoldCost: 0,
    defaultMoldLifeShots: 0,
    defaultFixtureCost: 1200,
    defaultModCost: 300,
    sweetSpotDesc: '1–150 件 · 激光雷达/相机精密定位支架',
    compatibleMaterialIds: ['al_6061', 'abs_pc', 'pa66_gf30'],
    summary: '零模具、尺寸精度 ±0.05 mm，保证多传感器外参刚性与基准面平面度。',
  },
  {
    id: 'sheet_metal',
    name: '激光切割 + 数控折弯钣金',
    category: 'forming',
    supportedRoles: ['bracket', 'waterproof_box', 'enclosure'],
    requiresHardTooling: false,
    leadTimeDays: [7, 15],
    defaultPartCost: 115,
    defaultPostCost: 45,
    defaultSetupCost: 450,
    defaultMoldCost: 0,
    defaultMoldLifeShots: 0,
    defaultFixtureCost: 1800,
    defaultModCost: 500,
    sweetSpotDesc: '10–1,000 件 · 底盘支架与检修舱门主力',
    compatibleMaterialIds: ['al_5052', 'q235_sheet'],
    summary: '无专用开模费、周期 7–15 天，配压铆螺母与焊接检具即可稳定小批量交付。',
  },
  {
    id: 'injection_soft_al',
    name: '软铝模注塑（小批桥接模）',
    category: 'molding',
    supportedRoles: ['enclosure', 'radome', 'bracket', 'waterproof_box'],
    requiresHardTooling: true,
    leadTimeDays: [25, 38],
    defaultPartCost: 48,
    defaultPostCost: 22,
    defaultSetupCost: 1200,
    defaultMoldCost: 45000,
    defaultMoldLifeShots: 5000,
    defaultFixtureCost: 4000,
    defaultModCost: 3500,
    sweetSpotDesc: '200–3,000 件 · 预量产桥接方案',
    compatibleMaterialIds: ['asa', 'pc_radome', 'pbt_radome', 'pp_radome', 'abs_pc', 'pa66_gf30'],
    summary: '模寿约 5,000 模次，模具费约钢模 50%–60%，适合百台到千台级预量产。',
  },
  {
    id: 'injection_p20',
    name: 'P20 钢模注塑（标准量产）',
    category: 'molding',
    supportedRoles: ['enclosure', 'radome', 'bracket', 'waterproof_box'],
    requiresHardTooling: true,
    leadTimeDays: [35, 55],
    defaultPartCost: 26,
    defaultPostCost: 15,
    defaultSetupCost: 1800,
    defaultMoldCost: 95000,
    defaultMoldLifeShots: 50000,
    defaultFixtureCost: 6500,
    defaultModCost: 6000,
    sweetSpotDesc: '1,000–30,000 件 · L4 规模化主力',
    compatibleMaterialIds: ['asa', 'pc_radome', 'pbt_radome', 'pp_radome', 'abs_pc', 'pa66_gf30'],
    summary: '模寿 50,000 模次，壁厚与雷达罩介电一致性最佳；要求设计冻结后再启动开模。',
  },
  {
    id: 'injection_hard_h13',
    name: 'H13 / S136 硬模注塑（大批量）',
    category: 'molding',
    supportedRoles: ['enclosure', 'radome', 'waterproof_box'],
    requiresHardTooling: true,
    leadTimeDays: [45, 60],
    defaultPartCost: 19,
    defaultPostCost: 12,
    defaultSetupCost: 2200,
    defaultMoldCost: 165000,
    defaultMoldLifeShots: 300000,
    defaultFixtureCost: 9000,
    defaultModCost: 9000,
    sweetSpotDesc: '10,000+ 件 · 高光/长寿命硬模',
    compatibleMaterialIds: ['asa', 'pc_radome', 'pbt_radome', 'pp_radome', 'abs_pc', 'pa66_gf30'],
    summary: '模寿 300,000 模次，适合万台级以上车规量产；前期 NRE 投入大、交付周期 45–60 天。',
  },
  {
    id: 'die_casting_al',
    name: '铝合金高压压铸（含 CNC 精加工）',
    category: 'molding',
    supportedRoles: ['waterproof_box', 'bracket'],
    requiresHardTooling: true,
    leadTimeDays: [40, 60],
    defaultPartCost: 72,
    defaultPostCost: 30,
    defaultSetupCost: 2500,
    defaultMoldCost: 135000,
    defaultMoldLifeShots: 50000,
    defaultFixtureCost: 8000,
    defaultModCost: 8500,
    sweetSpotDesc: '1,500+ 件 · IP67 域控/高压盒散热壳体',
    compatibleMaterialIds: ['adc12'],
    summary: '一体化散热筋与 IP67 密封槽成型，单件效率极高；需配合后道 CNC 精加工密封面。',
  },
];

export const PART_ROLE_LABELS: Record<PartRole, string> = {
  enclosure: '车身/车顶大罩壳',
  bracket: '传感器/底盘结构支架',
  radome: '77GHz 毫米波雷达罩',
  waterproof_box: 'IP67 域控/高压防水盒',
};

export const RADAR_77GHZ_GUIDANCE: readonly string[] = [
  '壁厚必须设计为半波长整数倍：按常见 ASA/PC/PBT（εr ≈ 2.8–3.2）估算，n=1 约 1.1–1.3 mm，n=2 约 2.2–2.6 mm，实模前需按所选牌号实测 εr 精确复算。',
  '严禁添加炭黑色母（含碳导电衰减雷达波），黑色外观须采用无碳/透波专用色母；严禁喷涂金属漆、珠光漆或含金属粉清漆。',
  '雷达主波束照射视场区内严禁布置加强筋、凸台、卡扣或壁厚突变，防止波束畸变与多径反射。',
];

/**
 * 含税报价一键去税（默认增值税 13%），保持高精度计算、返回两位小数展示值。
 */
export function stripTaxToUntaxed(taxedAmount: number, taxRate: number = 0.13): number {
  if (!Number.isFinite(taxedAmount) || taxedAmount < 0) return 0;
  const safeRate = Number.isFinite(taxRate) && taxRate >= 0 ? taxRate : 0.13;
  return round2(taxedAmount / (1 + safeRate));
}

export interface ComputeUnitCostParams {
  totalPartVolume: number;
  batchSize?: number;
  partCost: number;
  postCost: number;
  setupCost: number;
  moldCost: number;
  moldLifeShots: number;
  fixtureCost: number;
  modCost: number;
  complexityFactor?: number;
}

/**
 * 计算单个工艺在总需求量 N 下的全生命周期不含税单件成本。
 * 严格包含：
 * - N = max(1, vehicleCount * qtyPerVehicle) 保护
 * - N_batch 默认等于 N 且 >= 1
 * - C_mold === 0 零模守卫（直接 C_mold_amort = 0，不除以 L_mold，避免 0 * Infinity = NaN）
 * - C_mold > 0 && L_mold <= 0 校验报错，防止静默清零
 * - C_fixture 与 C_mod 按总需求 N 摊销，绝不随硅胶翻模次数倍增
 */
export function computeProcessUnitCost(params: ComputeUnitCostParams): {
  breakdown: ProcessUnitCostBreakdown;
  validationError?: string;
} {
  const N = Math.max(1, Math.floor(Number.isFinite(params.totalPartVolume) ? params.totalPartVolume : 1));
  const batchSizeRaw = params.batchSize ?? N;
  const NBatch = Math.max(1, Math.floor(Number.isFinite(batchSizeRaw) ? batchSizeRaw : N));
  const kComplex = Math.max(1, Number.isFinite(params.complexityFactor ?? 1) ? (params.complexityFactor ?? 1) : 1);

  const cPart = Math.max(0, Number.isFinite(params.partCost) ? params.partCost : 0);
  const cPost = Math.max(0, Number.isFinite(params.postCost) ? params.postCost : 0);
  const cSetup = Math.max(0, Number.isFinite(params.setupCost) ? params.setupCost : 0);
  const cMold = Math.max(0, Number.isFinite(params.moldCost) ? params.moldCost : 0);
  const cFixture = Math.max(0, Number.isFinite(params.fixtureCost) ? params.fixtureCost : 0);
  const cMod = Math.max(0, Number.isFinite(params.modCost) ? params.modCost : 0);

  let validationError: string | undefined;
  let moldSetsCount = 0;
  let moldTotalAmortized = 0;

  if (cMold === 0) {
    // 零模工艺守卫：绝不执行除以 L_mold
    moldSetsCount = 0;
    moldTotalAmortized = 0;
  } else {
    if (!Number.isFinite(params.moldLifeShots) || params.moldLifeShots <= 0) {
      validationError = '模具费用大于 0 时，模具寿命 L_mold 必须 ≥ 1，当前已按 1 套兜底计算，请补充有效寿命。';
      moldSetsCount = 1;
    } else {
      moldSetsCount = Math.ceil(N / params.moldLifeShots);
    }
    moldTotalAmortized = cMold * kComplex * moldSetsCount;
  }

  const batchCount = Math.ceil(N / NBatch);
  const setupPerUnit = (cSetup * batchCount) / N;
  const moldPerUnit = moldTotalAmortized / N;
  // 检具与改模费独立按总需求 N 摊销，绝不随翻模次数倍增
  const fixtureAndModPerUnit = (cFixture + cMod) / N;

  const unitTotalCostUntaxed = cPart + cPost + setupPerUnit + moldPerUnit + fixtureAndModPerUnit;
  const lifecycleTotalCostUntaxed = unitTotalCostUntaxed * N;

  return {
    breakdown: {
      totalPartVolume: N,
      partCost: round2(cPart),
      postCost: round2(cPost),
      setupPerUnit: round2(setupPerUnit),
      moldTotalAmortized: round2(moldTotalAmortized),
      moldSetsCount,
      moldPerUnit: round2(moldPerUnit),
      fixtureAndModPerUnit: round2(fixtureAndModPerUnit),
      unitTotalCostUntaxed: round2(unitTotalCostUntaxed),
      lifecycleTotalCostUntaxed: round2(lifecycleTotalCostUntaxed),
    },
    validationError,
  };
}

function getEffectivePresetParams(preset: ProcessPreset, override?: ProcessCostOverride, globalComplexity?: number) {
  return {
    partCost: override?.partCost ?? preset.defaultPartCost,
    postCost: override?.postCost ?? preset.defaultPostCost,
    setupCost: override?.setupCost ?? preset.defaultSetupCost,
    moldCost: override?.moldCost ?? preset.defaultMoldCost,
    moldLifeShots: override?.moldLifeShots ?? preset.defaultMoldLifeShots,
    fixtureCost: override?.fixtureCost ?? preset.defaultFixtureCost,
    modCost: override?.modCost ?? preset.defaultModCost,
    complexityFactor: override?.complexityFactor ?? globalComplexity ?? 1,
  };
}

const VOLUME_CURVE_TICKS = [5, 10, 20, 25, 50, 100, 200, 500, 1000, 3000, 5000];

/**
 * 评估当前零件角色、批量、交期、成熟度与 77GHz 透波硬约束下的全工艺 ROI 排行与盈亏平衡曲线。
 */
export function evaluateProcessRoi(input: ProcessRoiInput): ProcessRoiResult {
  const safeVehicleCount = Math.max(1, Math.floor(Number.isFinite(input.vehicleCount) ? input.vehicleCount : 1));
  const safeQtyPerVehicle = Math.max(1, Math.floor(Number.isFinite(input.qtyPerVehicle) ? input.qtyPerVehicle : 1));
  const totalPartVolume = safeVehicleCount * safeQtyPerVehicle;
  const effectiveRadarTransparent = input.radarTransparent || input.partRole === 'radome';

  const materialMap = new Map(MATERIAL_CATALOG.map((m) => [m.id, m]));

  // 过滤出适配当前零件角色（且若开启 77GHz 透波则必须有透波安全材料）的工艺
  const candidatePresets = PROCESS_PRESETS.filter((preset) => {
    if (!preset.supportedRoles.includes(input.partRole)) return false;
    if (effectiveRadarTransparent) {
      const hasRadarMaterial = preset.compatibleMaterialIds.some(
        (id) => materialMap.get(id)?.radar77GHzSafe === true,
      );
      if (!hasRadarMaterial) return false;
    }
    return true;
  });

  const evaluated: ProcessRoiEvaluationItem[] = candidatePresets.map((preset) => {
    const eff = getEffectivePresetParams(
      preset,
      input.overrides?.[preset.id],
      input.complexityFactor,
    );
    const { breakdown, validationError } = computeProcessUnitCost({
      totalPartVolume,
      batchSize: input.batchSize,
      ...eff,
    });

    const compatibleMaterials = preset.compatibleMaterialIds
      .map((id) => materialMap.get(id))
      .filter((m): m is MaterialSpec => Boolean(m));

    const recommendedMaterials = effectiveRadarTransparent
      ? compatibleMaterials.filter((m) => m.radar77GHzSafe)
      : compatibleMaterials;

    const excludedCount = compatibleMaterials.length - recommendedMaterials.length;
    const excludedMaterialsNote =
      effectiveRadarTransparent && excludedCount > 0
        ? '已依据 77GHz 透波硬约束自动剔除 PA66+GF30、碳纤维及全部金属材料'
        : undefined;

    const exceedsDeliveryWindow = preset.leadTimeDays[0] > input.deliveryWindowDays;
    const conceptHardToolingBlocked =
      input.designMaturity === 'concept' && preset.requiresHardTooling;

    const warnings: string[] = [];
    if (validationError) warnings.push(validationError);
    if (exceedsDeliveryWindow) {
      warnings.push(
        `交付周期 ${preset.leadTimeDays[0]}–${preset.leadTimeDays[1]} 天超出当前窗口（${input.deliveryWindowDays} 天），已降权预警。`,
      );
    }
    if (conceptHardToolingBlocked) {
      warnings.push('当前处于「概念样车」阶段，结构尚未冻结，严禁直接开硬模，已降权预警。');
    }
    if (input.ip67Required && preset.id === 'print_3d') {
      warnings.push('3D 打印件存在层间微孔与吸湿蠕变，直接用于 IP67 密封壳体需二次浸渍密封处理。');
    }
    if (input.outdoorUv && recommendedMaterials.every((m) => m.outdoorUvRating !== '高')) {
      warnings.push('户外长期暴晒工况请优先指定抗 UV 改性牌号或表面防护涂层。');
    }

    const demoted = exceedsDeliveryWindow || conceptHardToolingBlocked;

    return {
      preset,
      breakdown,
      recommendedMaterials,
      excludedMaterialsNote,
      exceedsDeliveryWindow,
      conceptHardToolingBlocked,
      demoted,
      warnings,
      validationError,
    };
  });

  // 排序：未降权（满足交期与成熟度）优先，组内按单件不含税全生命周期成本升序
  evaluated.sort((a, b) => {
    if (a.demoted !== b.demoted) return a.demoted ? 1 : -1;
    return a.breakdown.unitTotalCostUntaxed - b.breakdown.unitTotalCostUntaxed;
  });

  // 生成跨批量盈亏平衡曲线（包含当前 totalPartVolume）
  const tickSet = new Set<number>([...VOLUME_CURVE_TICKS, totalPartVolume]);
  const sortedTicks = Array.from(tickSet).sort((a, b) => a - b);

  const volumeCurve = sortedTicks.map((vol) => {
    const costs: Partial<Record<ProcessId, number>> = {};
    for (const item of evaluated) {
      const eff = getEffectivePresetParams(
        item.preset,
        input.overrides?.[item.preset.id],
        input.complexityFactor,
      );
      const { breakdown } = computeProcessUnitCost({
        totalPartVolume: vol,
        // 曲线上按单批投产评估标准趋势（若用户显式设置了小批量则复用）
        batchSize: input.batchSize ? Math.min(input.batchSize, vol) : vol,
        ...eff,
      });
      costs[item.preset.id] = breakdown.unitTotalCostUntaxed;
    }
    return { volume: vol, costs };
  });

  return {
    totalPartVolume,
    items: evaluated,
    recommendedProcessId: evaluated[0]?.preset.id ?? null,
    radarGuidance: effectiveRadarTransparent ? [...RADAR_77GHZ_GUIDANCE] : null,
    volumeCurve,
  };
}

// ============================================================================
// BOM What-if 回写策略校验与动作生成器（§3.5.3 硬性规则）
// ============================================================================

export interface BomWritebackRequest {
  /** 回写目标模式：unit 行允许 override_item；打包行禁止 override_item，仅允许 delta_total */
  pricingMode: 'unit' | 'package_master' | 'package_member' | 'standalone';
  targetLineId?: string;
  partName: string;
  subsystem?: string;
  processName: string;
  /** 新工艺全生命周期单件不含税成本 */
  newUnitCostUntaxed: number;
  /** 单车件数 */
  qtyPerVehicle: number;
  /** 基准单件不含税价（打包行或 delta_total 模式必填，null 时不可隐式当作 0） */
  benchmarkUnitPriceUntaxed: number | null;
  /** delta_total 是否在利润前生效（默认 true） */
  applyBeforeProfit?: boolean;
}

export interface BomWritebackResult {
  ok: boolean;
  action?: WhatIfAction;
  error?: string;
  modeUsed?: 'override_item' | 'delta_total';
}

/**
 * 严格按 §3.5.3 构造 BOM What-if 回写动作：
 * 1. pricingMode === 'unit' 且提供 targetLineId：生成 override_item（直接覆盖该行不含税单价）。
 * 2. pricingMode === 'package_master' 或 'package_member'：禁止生成 override_item，
 *    强制转为 delta_total，差额 = round2((newUnitCostUntaxed - benchmarkUnitPriceUntaxed) * qtyPerVehicle)；
 *    若 benchmarkUnitPriceUntaxed 为 null/非有限数，直接拒绝并要求用户手工填写基准价（绝不隐式当作 0）。
 * 3. standalone：若提供了 targetLineId 且用户选择绑定某条 unit 行走 override_item，否则走 delta_total（同样校验基准价）。
 */
export function buildBomWhatIfWritebackAction(req: BomWritebackRequest): BomWritebackResult {
  if (!Number.isFinite(req.newUnitCostUntaxed) || req.newUnitCostUntaxed < 0) {
    return { ok: false, error: '工艺测算单件成本无效，无法回写 BOM。' };
  }
  const safeQty = Math.max(1, Math.floor(Number.isFinite(req.qtyPerVehicle) ? req.qtyPerVehicle : 1));
  const id = `act-proc-${Date.now()}`;

  if (req.pricingMode === 'unit' && req.targetLineId) {
    return {
      ok: true,
      modeUsed: 'override_item',
      action: {
        id,
        label: `工艺换型：${req.partName} → ${req.processName}`,
        enabled: true,
        type: 'override_item',
        targetLineId: req.targetLineId,
        overridePriceUntaxed: round2(req.newUnitCostUntaxed),
      },
    };
  }

  // package_master / package_member / standalone 均严禁直接覆盖打包行单价，必须走 delta_total 且校验基准价
  if (
    req.benchmarkUnitPriceUntaxed === null ||
    req.benchmarkUnitPriceUntaxed === undefined ||
    !Number.isFinite(req.benchmarkUnitPriceUntaxed) ||
    req.benchmarkUnitPriceUntaxed < 0
  ) {
    return {
      ok: false,
      error:
        req.pricingMode === 'package_master' || req.pricingMode === 'package_member'
          ? '该零件属于打包组行，禁止直接覆盖包价；请填写「单件估算基准价（不含税）」以按整车差额写回，或先在 BOM 台账一键拆包。'
          : '请先填写「单件估算基准价（不含税）」后再生成整车差额动作，避免空白基准价被隐式当作 0 元。',
    };
  }

  const deltaUntaxed = round2((req.newUnitCostUntaxed - req.benchmarkUnitPriceUntaxed) * safeQty);

  return {
    ok: true,
    modeUsed: 'delta_total',
    action: {
      id,
      label: `工艺差额：${req.partName}（${req.processName}，${safeQty}件/车）`,
      enabled: true,
      type: 'delta_total',
      deltaUntaxed,
      applyBeforeProfit: req.applyBeforeProfit ?? true,
      relatedSubsystem: req.subsystem,
    },
  };
}
