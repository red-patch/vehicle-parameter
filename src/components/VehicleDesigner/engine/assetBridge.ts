import type { SheetData, VehicleParameter } from '../../../types';
import { BODY_TYPE_META, deriveParams } from '../deriveParams';
import { parseTireDetails } from '../parseParams';
import type { DerivedMetrics, VehicleParams } from '../types';

export interface MatchedAssetField {
  assetField: string;
  targetKey: keyof VehicleParams;
  targetLabel: string;
  value: string;
}

const firstNumber = (raw: string | number): number | null => {
  const m = String(raw ?? '').match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return Number.isFinite(n) ? n : null;
};

const threeDims = (raw: string | number): [number, number, number] | null => {
  const m = String(raw ?? '').match(/(\d{3,5})\s*[*×xX]\s*(\d{3,5})\s*[*×xX]\s*(\d{3,5})/);
  if (!m) return null;
  return [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])];
};

/**
 * 从 VPW 资产数据表中智能抽取可用于概念设计的参数基准。
 * 只读解析，不修改原资产文件。
 */
export function extractDesignerParamsFromAsset(sheet: SheetData): {
  patch: Partial<VehicleParams>;
  matchedFields: MatchedAssetField[];
} {
  const patch: Partial<VehicleParams> = {};
  const matchedFields: MatchedAssetField[] = [];
  const seenTargets = new Set<string>();

  const record = (
    assetField: string,
    targetKey: keyof VehicleParams,
    targetLabel: string,
    val: VehicleParams[keyof VehicleParams],
  ) => {
    (patch as Record<string, unknown>)[targetKey] = val;
    if (!seenTargets.has(targetKey)) {
      seenTargets.add(targetKey);
      matchedFields.push({ assetField, targetKey, targetLabel, value: String(val) });
    }
  };

  let cargoInnerL: number | null = null;
  let cargoInnerW: number | null = null;

  for (const row of sheet.data) {
    const name = (row.name || '').trim();
    const val = row.value;
    if (val === undefined || val === null || String(val).trim() === '') continue;
    const rawStr = String(val).trim();

    if (/外廓尺寸|整车尺寸/.test(name)) {
      const dims = threeDims(rawStr);
      if (dims) {
        record(name, 'chassisLength', '底盘/整车参考长', dims[0]);
        record(name, 'cargoWidth', '货厢参考宽', dims[1]);
        record(name, 'overallHeight', '整车高度', dims[2]);
        continue;
      }
    }

    if (/^(?:整车|外形尺寸)?长(?:度)?$|^外形尺寸长/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 1500) record(name, 'chassisLength', '底盘/整车参考长', n);
    } else if (/^(?:整车|外形尺寸)?宽(?:度)?$|^外形尺寸宽/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 800) record(name, 'cargoWidth', '货厢/整车参考宽', n);
    } else if (/^(?:整车|外形尺寸)?高(?:度)?$|^外形尺寸高/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 1200) record(name, 'overallHeight', '整车高度', n);
    } else if (/货厢.*尺寸|货箱.*尺寸|货厢内尺寸/.test(name)) {
      const dims = threeDims(rawStr);
      if (dims) {
        cargoInnerL = dims[0];
        cargoInnerW = dims[1];
        record(name, 'cargoLength', '货厢长度', dims[0]);
        record(name, 'cargoWidth', '货厢宽度', dims[1]);
      }
    } else if (/货厢长|货箱长/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 1000) {
        cargoInnerL = n;
        record(name, 'cargoLength', '货厢长度', n);
      }
    } else if (/货厢宽|货箱宽/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 800) {
        cargoInnerW = n;
        record(name, 'cargoWidth', '货厢宽度', n);
      }
    } else if (/轴距/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 1000) record(name, 'wheelbase', '轴距', n);
    } else if (/轮距/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 800) record(name, 'trackWidth', '轮距', n);
    } else if (/前悬/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 200) record(name, 'chassisOverhangFront', '前悬长度', n);
    } else if (/货台高/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 300) record(name, 'platformHeight', '货台高度', n);
    } else if (/离地间隙/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 80) record(name, 'chassisGroundClearance', '最小离地间隙', n);
    } else if (/接近角/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n > 0 && n < 80) record(name, 'approachAngle', '接近角', n);
    } else if (/离去角/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n > 0 && n < 80) record(name, 'departureAngle', '离去角', n);
    } else if (/轮胎规格|轮胎型号/.test(name)) {
      const details = parseTireDetails(rawStr);
      if (details) {
        record(name, 'tireSpec', '轮胎规格', rawStr);
        record(name, 'wheelRadius', '车轮半径', details.radius);
      }
    } else if (/电量|总储电量|电池容量/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 2 && n <= 400) record(name, 'batteryKwh', '电池电量', n);
    } else if (/额定载质量|额定载重/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 50) record(name, 'payloadKg', '额定载重', n);
    } else if (/最高车速/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 5) record(name, 'targetMaxSpeedKmh', '最高设计车速', n);
    } else if (/峰值功率|电机功率/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 2) record(name, 'motorPeakPowerKw', '电机峰值功率', n);
    } else if (/峰值扭矩|电机扭矩/.test(name)) {
      const n = firstNumber(rawStr);
      if (n && n >= 20) record(name, 'motorPeakTorqueNm', '电机峰值扭矩', n);
    } else if (/最小转弯半径/.test(name)) {
      // 只作参考，不直接覆盖转角
    }
  }

  // 若货厢长刚好等于整车长且有内长则无需额外修正；若从外廓长推了底盘长但没货厢长，可适当保留默认比例
  if (cargoInnerL && !patch.cargoLength) patch.cargoLength = cargoInnerL;
  if (cargoInnerW && !patch.cargoWidth) patch.cargoWidth = cargoInnerW;

  return { patch, matchedFields };
}

/** 将设计器概念方案转换为标准 VPW 资产参数数组，供 SaveAssetModal 入库 */
export function buildAssetParametersFromDesign(
  rawParams: VehicleParams,
  derived: DerivedMetrics,
  configName: string,
): VehicleParameter[] {
  const p = deriveParams(rawParams);
  const meta = BODY_TYPE_META[p.bodyType] ?? BODY_TYPE_META.logistics;
  const rows: Array<{ group: string; name: string; value: string | number }> = [
    { group: '整车尺寸', name: '车型名称', value: configName },
    { group: '整车尺寸', name: '车型族群', value: '无人车' },
    { group: '整车尺寸', name: '上装形态', value: meta.label },
    { group: '整车尺寸', name: '外廓尺寸(长×宽×高)', value: `${Math.round(p.actualOverallLength)}×${Math.round(p.overallWidth)}×${Math.round(p.overallHeight)}` },
    { group: '整车尺寸', name: '整车长度(mm)', value: Math.round(p.actualOverallLength) },
    { group: '整车尺寸', name: '整车宽度(mm)', value: Math.round(p.overallWidth) },
    { group: '整车尺寸', name: '整车高度(mm)', value: Math.round(p.overallHeight) },
    { group: '整车尺寸', name: '智驾顶高(mm)', value: Math.round(p.sensorTopHeight) },

    { group: '底盘参数', name: '底盘长度(mm)', value: Math.round(p.chassisLength) },
    { group: '底盘参数', name: '底盘宽度(mm)', value: Math.round(p.chassisWidth) },
    { group: '底盘参数', name: '轴距(mm)', value: Math.round(p.wheelbase) },
    { group: '底盘参数', name: '轮距(mm)', value: Math.round(p.trackWidth) },
    { group: '底盘参数', name: '前悬(mm)', value: Math.round(p.chassisOverhangFront) },
    { group: '底盘参数', name: '后悬(mm)', value: Math.round(p.chassisOverhangRear) },
    { group: '底盘参数', name: '货台离地高度(mm)', value: Math.round(p.platformHeight) },
    { group: '底盘参数', name: '最小离地间隙(mm)', value: Math.round(p.chassisGroundClearance) },
    { group: '底盘参数', name: '接近角(°)', value: p.approachAngle },
    { group: '底盘参数', name: '离去角(°)', value: p.departureAngle },
    { group: '底盘参数', name: '纵向通过角(°)', value: derived.breakoverAngle },
    { group: '底盘参数', name: '轮胎规格', value: p.tireSpec },

    { group: '货厢与装载', name: '货厢外廓尺寸(mm)', value: `${Math.round(p.cargoLength)}×${Math.round(p.cargoWidth)}×${Math.round(p.cargoHeight)}` },
    { group: '货厢与装载', name: '货厢内空尺寸(mm)', value: `${Math.round(p.innerCargoLength)}×${Math.round(p.innerCargoWidth)}×${Math.round(p.innerCargoHeight)}` },
    { group: '货厢与装载', name: '货厢有效容积(m³)', value: p.innerCargoVolume },
    { group: '货厢与装载', name: '标准载具装入数(件)', value: derived.packingTotal },
    { group: '货厢与装载', name: '容积利用率(%)', value: derived.packingUtilizationPct },

    { group: '三电与续航', name: '电池电量(kWh)', value: p.batteryKwh },
    { group: '三电与续航', name: '整备质量(kg)', value: derived.curbWeightKg },
    { group: '三电与续航', name: '额定载质量(kg)', value: p.payloadKg },
    { group: '三电与续航', name: '满载总质量(kg)', value: derived.gvwKg },
    { group: '三电与续航', name: '预估满载续航(km)', value: derived.estimatedRangeKm },
    { group: '三电与续航', name: '百公里电耗(kWh/100km)', value: derived.energyPer100Km },
    { group: '三电与续航', name: 'L4 智驾持续功耗(W)', value: p.autonomousPowerW },

    { group: '机动与动力', name: '最小转弯半径(m)', value: derived.turningRadiusOuterM },
    { group: '机动与动力', name: '转向形式', value: p.isFourWheelSteer ? '四轮转向 (4WS)' : '前轮转向 (2WS)' },
    { group: '机动与动力', name: '驱动电机峰值功率(kW)', value: p.motorPeakPowerKw },
    { group: '机动与动力', name: '驱动电机峰值扭矩(N·m)', value: p.motorPeakTorqueNm },
    { group: '机动与动力', name: '最大爬坡度(%)', value: derived.maxGradePct },
    { group: '机动与动力', name: '最高设计车速(km/h)', value: p.targetMaxSpeedKmh },

    { group: 'L4 智驾感知', name: '主雷达安装高度(mm)', value: Math.round(derived.lidarHeightMm) },
    { group: 'L4 智驾感知', name: '车头近场盲区(m)', value: derived.frontBlindSpotM },
    { group: 'L4 智驾感知', name: '前向近场补盲', value: p.hasFrontBlindLidar ? '已配置' : '未配置' },
  ];

  return rows.map((r, i) => ({
    id: `vd-${i + 1}-${r.name}`,
    group: r.group,
    name: r.name,
    value: r.value,
    productName: configName,
    editedBy: 'manual',
  }));
}
