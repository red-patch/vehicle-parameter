import { REGULATION_PROFILES } from '../deriveParams';
import type { SensorOcclusionDiagnostic } from '../sensorKit/types';
import type { DerivedMetrics, HealthIssue, VehicleParams } from '../types';

/** 工程物理约束与 L4 法规红线全量体检（纯函数） */
export function evaluateHealth(
  params: VehicleParams,
  derived: DerivedMetrics,
  sensorOcclusionDiagnostics?: SensorOcclusionDiagnostic[],
): HealthIssue[] {
  const issues: HealthIssue[] = [];

  // 1. 轮包干涉校验
  if (params.platformHeight < derived.minPlatformHeightByWheel) {
    issues.push({
      id: 'wheel-conflict',
      severity: 'error',
      category: 'geometry',
      title: '货台与车轮包络干涉',
      detail: `货台高 ${params.platformHeight}mm 低于轮包最小需求 ${derived.minPlatformHeightByWheel}mm（2×轮径+80mm行程）`,
      targetKey: 'platformHeight',
      domain: 'geometry',
      quickFix: {
        label: `抬升货台至 ${derived.minPlatformHeightByWheel}mm`,
        patch: { platformHeight: derived.minPlatformHeightByWheel },
      },
    });
  }

  // 2. 电池包垂直布置空间校验
  if (params.platformHeight < derived.minPlatformHeightByBattery) {
    issues.push({
      id: 'battery-pack-conflict',
      severity: 'error',
      category: 'powertrain',
      title: '底盘电池包垂直空间不足',
      detail: `${params.batteryKwh}kWh 电池包估算厚 ${derived.batteryPackThicknessMm}mm，叠加离地间隙后建议货台 ≥ ${derived.minPlatformHeightByBattery}mm`,
      targetKey: 'platformHeight',
      domain: 'powertrain',
      quickFix: {
        label: `抬升货台至 ${derived.minPlatformHeightByBattery}mm`,
        patch: { platformHeight: derived.minPlatformHeightByBattery },
      },
    });
  }

  // 3. 后悬过短
  if (params.chassisOverhangRear < 300) {
    issues.push({
      id: 'rear-overhang-short',
      severity: 'error',
      category: 'geometry',
      title: '底盘后悬过短',
      detail: `当前后悬 ${Math.round(params.chassisOverhangRear)}mm（< 300mm），可能影响后防撞梁及悬挂布置`,
      targetKey: 'wheelbase',
      domain: 'geometry',
    });
  }

  // 4. 货厢尾部悬臂超出过大
  if (params.cargoRearOverhang > params.wheelbase * 0.45) {
    issues.push({
      id: 'cargo-cantilever',
      severity: 'warning',
      category: 'geometry',
      title: '货厢尾部超出底盘过多',
      detail: `货厢超出底盘 ${Math.round(params.cargoRearOverhang)}mm，建议 ≤ 轴距的 45%（${Math.round(params.wheelbase * 0.45)}mm）以防甩尾/翘头`,
      targetKey: 'cargoLength',
      domain: 'geometry',
    });
  }

  // 5. 轴轮比校核
  if (derived.wheelbaseTrackRatio < 1.4 || derived.wheelbaseTrackRatio > 2.0) {
    issues.push({
      id: 'wheelbase-track-ratio',
      severity: 'warning',
      category: 'dynamics',
      title: `轴轮比 ${derived.wheelbaseTrackRatio} 超出常规区间`,
      detail: '建议轴距 / 轮距保持在 1.40 ~ 2.00 之间以兼顾直线稳定与转弯灵活性',
      targetKey: 'wheelbase',
      domain: 'geometry',
    });
  }

  // 6. 轴荷分配失衡
  if (derived.frontAxleLoadRatio < 0.28 || derived.rearAxleLoadRatio > 0.68) {
    issues.push({
      id: 'axle-load-imbalance',
      severity: 'warning',
      category: 'powertrain',
      title: `前后轴荷分配偏重（前 ${Math.round(derived.frontAxleLoadRatio * 100)}% / 后 ${Math.round(derived.rearAxleLoadRatio * 100)}%）`,
      detail: '后轴载荷偏重可能削弱前轮转向抓地力，可适当缩短货厢后伸或前移轴距',
      targetKey: 'payloadKg',
      domain: 'powertrain',
    });
  }

  // 7. 抗侧翻稳定性 SSF
  if (derived.staticStabilityFactor < 1.0) {
    issues.push({
      id: 'rollover-ssf',
      severity: 'warning',
      category: 'dynamics',
      title: `抗侧翻因子 SSF 偏低（${derived.staticStabilityFactor}）`,
      detail: '轮距过窄或整车质心过高，建议加宽轮距或降低货台/整车高度（建议 SSF ≥ 1.00）',
      targetKey: 'trackWidth',
      domain: 'geometry',
    });
  }

  // 8. 最大爬坡能力不足
  if (derived.maxGradePct < 15) {
    issues.push({
      id: 'gradeability-low',
      severity: 'warning',
      category: 'dynamics',
      title: `满载爬坡能力偏弱（${derived.maxGradePct}%）`,
      detail: '城市地库/立交匝道通常要求 ≥ 15% 爬坡度，可提升电机扭矩或主减速比',
      targetKey: 'motorPeakTorqueNm',
      domain: 'dynamics',
    });
  }

  // 9. L4 感知：后向视野被货厢遮挡（当未传入多传感器自遮挡诊断时走旧版单雷达启发式）
  const hasMultiSensorDiagnostics = Array.isArray(sensorOcclusionDiagnostics);
  if (!hasMultiSensorDiagnostics && derived.rearLidarBlocked) {
    const suggestedHeight = Math.round(params.overallHeight + 60);
    issues.push({
      id: 'rear-lidar-blocked',
      severity: 'warning',
      category: 'perception',
      title: '主雷达低于货厢顶面（存在后向遮挡）',
      detail: `当前货厢高出主雷达 ${Math.round(params.overallHeight - params.sensorTopHeight)}mm，后向形成约 ${derived.rearBlockedAngleDeg}° 盲区`,
      targetKey: 'sensorTopHeight',
      domain: 'perception',
      quickFix: {
        label: `抬高雷达至 ${suggestedHeight}mm`,
        patch: { sensorTopHeight: suggestedHeight },
      },
    });
  }

  // 10. L4 感知：车头近场盲区过大
  if ((!params.sensorKit && !params.hasFrontBlindLidar && derived.frontBlindSpotM > 4.5) || (params.sensorKit && derived.frontBlindSpotM > 4.5)) {
    issues.push({
      id: 'front-blind-large',
      severity: 'warning',
      category: 'perception',
      title: `车头近场盲区偏大（${derived.frontBlindSpotM}m）`,
      detail: params.sensorKit
        ? '当前多传感器套件前向贴地盲区偏大，建议调整前补盲俯仰角或增加前保险杠补盲节点'
        : '主雷达被前舱遮挡或下视角不足，建议增大下视 VFOV 或加装前向补盲雷达',
      targetKey: params.sensorKit ? 'sensorKit' : 'hasFrontBlindLidar',
      domain: 'perception',
      ...(params.sensorKit
        ? {}
        : {
            quickFix: {
              label: '加装前向补盲雷达',
              patch: { hasFrontBlindLidar: true },
            },
          }),
    });
  }

  // 10b. 多传感器自遮挡诊断（规范基准态下近场 0–5m 理论格数 >= 20 且遮挡率 >= 25% 触发）
  if (sensorOcclusionDiagnostics) {
    for (const diag of sensorOcclusionDiagnostics) {
      if (diag.skippedLowSample || diag.occludedRatio < 0.25) continue;
      issues.push({
        id: `sensor-occluded-${diag.sensorId}`,
        severity: 'warning',
        category: 'perception',
        title: `传感器 ${diag.code} 自遮挡偏高（${Math.round(diag.occludedRatio * 100)}%）`,
        detail: `${diag.name} 近场 0–5m 理论视野有 ${diag.occludedCells}/${diag.theoreticalCells} 格被车身/支架遮挡，建议外移安装偏置或调整俯仰角`,
        targetKey: 'sensorKit',
        domain: 'perception',
      });
    }
  }

  // 11. 法规场景红线校验
  const reg = params.regulationProfile === 'custom'
    ? {
        name: '自定义红线',
        maxLengthMm: params.customRegMaxLength,
        maxWidthMm: params.customRegMaxWidth,
        maxHeightMm: params.customRegMaxHeight,
        maxSpeedKmh: params.customRegMaxSpeed,
        maxTurnRadiusM: params.customRegMaxTurnRadius,
        maxGvwKg: params.customRegMaxGvw,
      }
    : REGULATION_PROFILES[params.regulationProfile];

  if (params.actualOverallLength > reg.maxLengthMm) {
    issues.push({
      id: 'regulation-length',
      severity: 'error',
      category: 'regulation',
      title: `整车总长超出「${reg.name}」限值`,
      detail: `当前 ${Math.round(params.actualOverallLength)}mm > 红线 ${reg.maxLengthMm}mm`,
      targetKey: 'cargoLength',
      domain: 'cargo',
    });
  }
  if (params.overallWidth > reg.maxWidthMm) {
    issues.push({
      id: 'regulation-width',
      severity: 'error',
      category: 'regulation',
      title: `整车宽度超出「${reg.name}」限值`,
      detail: `当前 ${Math.round(params.overallWidth)}mm > 红线 ${reg.maxWidthMm}mm`,
      targetKey: 'cargoWidth',
      domain: 'cargo',
    });
  }
  if (params.overallHeight > reg.maxHeightMm) {
    issues.push({
      id: 'regulation-height',
      severity: 'error',
      category: 'regulation',
      title: `整车高度超出「${reg.name}」限值`,
      detail: `当前 ${Math.round(params.overallHeight)}mm > 红线 ${reg.maxHeightMm}mm`,
      targetKey: 'overallHeight',
      domain: 'cargo',
    });
  }
  if (params.targetMaxSpeedKmh > reg.maxSpeedKmh) {
    issues.push({
      id: 'regulation-speed',
      severity: 'warning',
      category: 'regulation',
      title: `设计车速高于「${reg.name}」上限`,
      detail: `当前 ${params.targetMaxSpeedKmh}km/h > 红线 ${reg.maxSpeedKmh}km/h`,
      targetKey: 'targetMaxSpeedKmh',
      domain: 'dynamics',
    });
  }
  if (derived.turningRadiusOuterM > reg.maxTurnRadiusM) {
    issues.push({
      id: 'regulation-turn',
      severity: 'warning',
      category: 'regulation',
      title: `最小转弯半径超出「${reg.name}」要求`,
      detail: `当前 ${derived.turningRadiusOuterM}m > 红线 ${reg.maxTurnRadiusM}m`,
      targetKey: 'maxSteerAngleDeg',
      domain: 'dynamics',
    });
  }
  if (derived.gvwKg > reg.maxGvwKg) {
    issues.push({
      id: 'regulation-gvw',
      severity: 'error',
      category: 'regulation',
      title: `满载总重超出「${reg.name}」限值`,
      detail: `当前 ${derived.gvwKg}kg > 红线 ${reg.maxGvwKg}kg`,
      targetKey: 'payloadKg',
      domain: 'powertrain',
    });
  }

  return issues;
}
