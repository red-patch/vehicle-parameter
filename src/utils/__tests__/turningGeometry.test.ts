import { describe, expect, it } from 'vitest';
import {
  calculateTurningGeometry,
  computeLTurnMinWidth,
  createPresetVehicle,
  solveFrontAngleFromRadius,
  solveMaxWheelbaseForRadius,
  solveRequiredFrontSteerForTarget,
  solveRequiredRearSteerForTarget,
  toRad,
} from '../turningGeometry';

describe('turningGeometry — Phase 1 核心引擎全量验收测试', () => {
  it('Golden Test Case：参考截图 L=2.300m, B=1.200m, 实测前轴 40.455° / 33.102°', () => {
    const input = createPresetVehicle('unmanned_campus', '截图基准车');
    input.inputMode = 'engineering';
    input.wheelbaseM = 2.3;
    input.frontTrackM = 1.2;
    input.rearTrackM = 1.2;
    input.frontInnerDeg = 40.455;
    input.frontOuterDeg = 33.102;
    input.rearInnerDeg = 0;
    input.rearOuterDeg = 0;

    const res = calculateTurningGeometry(input);
    expect(res.valid).toBe(true);
    expect(res.motionMode).toBe('turning');

    // 精确解析真值验证（调和平均等效角 <=> 余切算术平均）
    const cotAvg = (1 / Math.tan(toRad(40.455)) + 1 / Math.tan(toRad(33.102))) / 2;
    const expectedY = 2.3 * cotAvg;
    const expectedRfo = Math.hypot(2.3, expectedY + 0.6);
    const expectedRfi = Math.hypot(2.3, expectedY - 0.6);
    const expectedRc = Math.hypot(1.15, expectedY);

    expect(Math.abs((res.icrY ?? 0) - expectedY)).toBeLessThan(1e-3);
    expect(Math.abs((res.wheelOuterRadiusM ?? 0) - expectedRfo)).toBeLessThan(1e-3);
    expect(Math.abs((res.wheelInnerRadiusM ?? 0) - expectedRfi)).toBeLessThan(1e-3);
    expect(Math.abs((res.centerRadiusM ?? 0) - expectedRc)).toBeLessThan(1e-3);

    // 参考截图中的理想推荐角：外轮 33.102° 对应推荐内轮 44.654°；内轮 40.455° 对应推荐外轮 30.547°
    expect(res.recommendedFrontInnerDeg).toBeCloseTo(44.654, 2);
    expect(res.recommendedFrontOuterDeg).toBeCloseTo(30.547, 2);
    expect(res.ackermannPct).toBeGreaterThan(60);
    expect(res.ackermannPct).toBeLessThan(70);
    expect(res.ackermannDeviationWarning).toBe(true);
    expect(res.reverseAckermannWarning).toBe(false);
  });

  it('理想阿克曼 2WS：PM 估算与工程精校结果严格一致（误差 <= 1mm）', () => {
    const pm = createPresetVehicle('mid_van');
    pm.inputMode = 'pm_estimate';
    pm.steeringArch = '2ws';
    pm.frontSteerDeg = 35;
    const pmRes = calculateTurningGeometry(pm);

    const eng = {
      ...pm,
      inputMode: 'engineering' as const,
      frontInnerDeg: pmRes.idealAngles.frontInnerDeg!,
      frontOuterDeg: pmRes.idealAngles.frontOuterDeg!,
      rearInnerDeg: 0,
      rearOuterDeg: 0,
    };
    const engRes = calculateTurningGeometry(eng);

    expect(Math.abs((pmRes.wheelOuterRadiusM ?? 0) - (engRes.wheelOuterRadiusM ?? 0))).toBeLessThan(1e-3);
    expect(Math.abs((pmRes.regulationEnvelope?.outerRadiusM ?? 0) - (engRes.regulationEnvelope?.outerRadiusM ?? 0))).toBeLessThan(1e-3);
    expect(engRes.ackermannPct).toBeCloseTo(100, 2);
    expect(engRes.ackermannDeviationWarning).toBe(false);
  });

  it('4WS 反相显著缩小转弯半径，对称反相时 ICR 位于轴距中点', () => {
    const v = createPresetVehicle('unmanned_urban');
    v.steeringArch = '4ws_opposite';
    v.frontSteerDeg = 30;
    v.rearSteerDeg = -30;
    const res = calculateTurningGeometry(v);
    expect(res.valid).toBe(true);
    expect(res.icrX).toBeCloseTo(v.wheelbaseM / 2, 4);
    expect(res.icrY).toBeCloseTo(v.wheelbaseM / (2 * Math.tan(toRad(30))), 4);
  });

  it('4WS 同相 |δ_r| > |δ_f|：转向符号 s=-1，理想轮角符号正确无反转', () => {
    const v = createPresetVehicle('generic');
    v.wheelbaseM = 3.0;
    v.frontTrackM = 1.6;
    v.rearTrackM = 1.6;
    v.steeringArch = '4ws_same';
    v.frontSteerDeg = 10;
    v.rearSteerDeg = 20;
    const res = calculateTurningGeometry(v);

    expect(res.motionMode).toBe('turning');
    expect(res.turnSign).toBe(-1);
    expect(res.icrY).toBeLessThan(0);
    // 正确值应为 +9.54° 左右，而不是符号反转的 -9.54°
    expect(res.idealAngles.frontOuterDeg).toBeCloseTo(9.54, 1);
  });

  it('纯蟹行（δ_f = δ_r != 0）与直行（δ_f = δ_r = 0）退化保护，绝不产生 NaN', () => {
    const crab = createPresetVehicle('unmanned_urban');
    crab.steeringArch = '4ws_same';
    crab.frontSteerDeg = 15;
    crab.rearSteerDeg = 15;
    const crabRes = calculateTurningGeometry(crab);
    expect(crabRes.motionMode).toBe('crab');
    expect(crabRes.wheelOuterRadiusM).toBeNull();
    expect(crabRes.crabAngleDeg).toBeCloseTo(15, 3);
    expect(crabRes.crabSweptWidthM).toBeGreaterThan(crab.bodyWidthM);

    const straight = createPresetVehicle('mid_van');
    straight.frontSteerDeg = 0;
    const straightRes = calculateTurningGeometry(straight);
    expect(straightRes.motionMode).toBe('straight');
    expect(straightRes.wheelOuterRadiusM).toBeNull();
  });

  it('4WS 同相 x_ICR <= x_min 时车尾外摆归零，且 180° 掉头公式自洽', () => {
    const v = createPresetVehicle('unmanned_urban');
    v.steeringArch = '4ws_same';
    v.frontSteerDeg = 30;
    v.rearSteerDeg = 18;
    const res = calculateTurningGeometry(v);
    expect(res.icrX).toBeLessThan(-v.rearOverhangM);
    expect(res.regulationEnvelope?.tailSwingM).toBe(0);
    expect(res.regulationEnvelope?.uTurnMinWidthM).toBeCloseTo(
      (res.regulationEnvelope?.frontOuterRadiusM ?? 0) + Math.abs(res.icrY ?? 0) + v.bodyWidthM / 2,
      4,
    );
  });

  it('ICR 落入轮距内/车体内告警，以及无钝角跳变', () => {
    const v = createPresetVehicle('unmanned_campus');
    v.wheelbaseM = 1.6;
    v.frontTrackM = 1.4;
    v.rearTrackM = 1.4;
    v.bodyWidthM = 1.6;
    v.steeringArch = '4ws_opposite';
    v.frontSteerDeg = 55;
    v.rearSteerDeg = -45;
    const res = calculateTurningGeometry(v);
    expect(res.icrInsideTrack).toBe(true);
    expect(res.regulationEnvelope?.icrInsideBody).toBe(true);
    expect(res.regulationEnvelope?.innerRadiusM).toBe(0);
    if (res.idealAngles.frontInnerDeg !== null) {
      expect(Math.abs(res.idealAngles.frontInnerDeg)).toBeLessThan(90);
    }
  });

  it('工程模式输入校验：拦截同轴异号、单轮 0° 以及负角反阿克曼告警', () => {
    const singleZero = createPresetVehicle('mid_van');
    singleZero.inputMode = 'engineering';
    singleZero.frontInnerDeg = 0;
    singleZero.frontOuterDeg = 25;
    const szRes = calculateTurningGeometry(singleZero);
    expect(szRes.valid).toBe(false);
    expect(szRes.issues.some((i) => i.code === 'AXLE_SINGLE_ZERO')).toBe(true);

    // 正常右转负角（|δ_fi|=35 > |δ_fo|=28）不应误报反阿克曼
    const rightTurn = createPresetVehicle('mid_van');
    rightTurn.inputMode = 'engineering';
    rightTurn.frontInnerDeg = -35;
    rightTurn.frontOuterDeg = -28;
    const rtRes = calculateTurningGeometry(rightTurn);
    expect(rtRes.valid).toBe(true);
    expect(rtRes.reverseAckermannWarning).toBe(false);

    // 负角反阿克曼（|δ_fi|=25 < |δ_fo|=30）应触发告警
    const revRight = { ...rightTurn, frontInnerDeg: -25, frontOuterDeg: -30 };
    expect(calculateTurningGeometry(revRight).reverseAckermannWarning).toBe(true);
  });

  it('GB 1589-2016 二步校核：常规轻卡应 PASS，且客车 0.6m 限值比货车 0.8m 更严格', () => {
    const truck = createPresetVehicle('light_truck');
    truck.regVehicleClass = 'truck';
    const truckRes = calculateTurningGeometry(truck);
    expect(truckRes.gb1589.applicable).toBe(true);
    expect(truckRes.gb1589.outerPass).toBe(true);
    expect(truckRes.gb1589.innerPass).toBe(true);
    expect(truckRes.gb1589.tailSwingPass).toBe(true);
    expect(truckRes.gb1589.overallPass).toBe(true);
    expect(truckRes.gb1589.tailSwingLimitM).toBe(0.8);

    // 超长后悬大面切为客车（0.6m 限值）可精确检出差异
    const longRearBus = createPresetVehicle('large_van');
    longRearBus.rearOverhangM = 3.6;
    longRearBus.regVehicleClass = 'bus';
    const busRes = calculateTurningGeometry(longRearBus);
    expect(busRes.gb1589.tailSwingLimitM).toBe(0.6);
    expect(busRes.gb1589.tailSwingAt12_5M).toBeGreaterThan(0.5);
  });

  it('GB 1589 无量纲 λ 参数化支持纯后轮转向（δ_f = 0, δ_r != 0）不除零', () => {
    const rearOnly = createPresetVehicle('unmanned_campus');
    rearOnly.inputMode = 'pm_estimate';
    rearOnly.steeringArch = '4ws_opposite';
    rearOnly.frontSteerDeg = 0;
    rearOnly.rearSteerDeg = -25;
    const res = calculateTurningGeometry(rearOnly);
    expect(res.valid).toBe(true);
    expect(res.gb1589.applicable).toBe(true);
    expect(res.gb1589.lambda12_5).not.toBeNull();
  });

  it('90° 直角弯分段精确解：r_f = R_in 处连续，r_f > R_in 时准确避免 0.41m 低估', () => {
    const atBoundaryLow = computeLTurnMinWidth(4.5, 2.0, 1.6, 2.0);
    const atBoundaryHigh = computeLTurnMinWidth(4.5, 2.0, 1.6, 2.00001);
    expect(Math.abs(atBoundaryLow - atBoundaryHigh)).toBeLessThan(1e-4);

    // DC2-01 数值反例：R_out=4.5, R_in=2.0, W=1.6, r_f=5.0 → 真实最小路宽 1.891m
    const wLargeFillet = computeLTurnMinWidth(4.5, 2.0, 1.6, 5.0);
    expect(wLargeFillet).toBeCloseTo(1.891, 2);
  });

  it('反向求解器：2WS 半径反推转角与最大轴距反推回代误差 <= 1mm，越界返回 infeasible', () => {
    const v = createPresetVehicle('mid_van');
    v.frontSteerDeg = 35;
    const fwd = calculateTurningGeometry(v);

    const solvedAngle = solveFrontAngleFromRadius(v, fwd.wheelOuterRadiusM!, 'wheel_outer');
    expect(solvedAngle.status).toBe('solved');
    if (solvedAngle.status === 'solved') {
      expect(solvedAngle.value).toBeCloseTo(35, 3);
    }

    const solvedWb = solveMaxWheelbaseForRadius(v, fwd.regulationEnvelope!.outerRadiusM, 'regulation');
    expect(solvedWb.status).toBe('solved');
    if (solvedWb.status === 'solved') {
      expect(Math.abs(solvedWb.value - v.wheelbaseM)).toBeLessThan(1e-3);
    }

    const infeasible = solveFrontAngleFromRadius(v, 1.2, 'wheel_outer');
    expect(infeasible.status).toBe('infeasible');
  });

  it('非单调 4WS 后轮反相角反推：U 型曲线内部极值可达且优先取最小可行转角根', () => {
    const v = createPresetVehicle('light_truck');
    v.frontSteerDeg = 36;
    const baseR = calculateTurningGeometry(v).regulationEnvelope!.outerRadiusM;
    const targetR = baseR - 1.2;

    const solved = solveRequiredRearSteerForTarget(v, targetR, 'outer_radius', 'regulation');
    expect(solved.status).toBe('solved');
    if (solved.status === 'solved') {
      const check = calculateTurningGeometry({
        ...v,
        steeringArch: '4ws_opposite',
        rearSteerDeg: -solved.value,
      });
      expect(Math.abs(check.regulationEnvelope!.outerRadiusM - targetR)).toBeLessThan(1e-3);
    }

    // 不可达目标必须返回 infeasible 及真实 minAchievable
    const impossible = solveRequiredRearSteerForTarget(v, 1.0, 'outer_radius', 'regulation');
    expect(impossible.status).toBe('infeasible');
    if (impossible.status === 'infeasible') {
      expect(impossible.minAchievable).toBeGreaterThan(1.0);
    }

    // 2WS 目标外廓半径反推前轮角
    const frontSolved = solveRequiredFrontSteerForTarget(v, baseR - 0.5, 'outer_radius', 'regulation');
    expect(frontSolved.status).toBe('solved');
  });
});
