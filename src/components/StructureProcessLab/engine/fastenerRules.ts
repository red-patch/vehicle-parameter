// ============================================================================
// VPW Phase 2「结构工艺」标准件防错与连接推荐规则引擎（EGM 定稿 §4.3）
// 5 条确定性硬规则：
//   1. 底盘高振（chassis_high）依 DIN 25201 禁用普通开口弹簧垫圈 DIN 127
//   2. 频繁拆装或高温工况禁用尼龙锁母 DIN 985 与高强度永久螺纹胶
//   3. 不锈钢 + 不锈钢（304+304 / 316+316）强警告冷焊咬死（Galling）
//   4. 结构承重件（structural）警告 304/316(A2-70) 不可直接替代 8.8/10.9 级碳钢螺栓
//   5. 不锈钢 + 铝件户外/盐雾强警告电偶腐蚀（Galvanic Corrosion）
// ============================================================================

import type {
  FastenerAdvisorInput,
  FastenerAdvisorResult,
  FastenerRuleAlert,
} from '../types';

export function evaluateFastenerRules(input: FastenerAdvisorInput): FastenerAdvisorResult {
  const recommendedAntiLoose: string[] = [];
  const forbiddenItems: string[] = [];
  const alerts: FastenerRuleAlert[] = [];

  // 规则 1：振动等级与防松件选型（DIN 25201）
  if (input.vibration === 'chassis_high') {
    forbiddenItems.push('DIN 127 普通开口弹簧垫圈（DIN 25201 明确指出高振重载下防松失效且易压平失弹）');
    recommendedAntiLoose.push('Nord-Lock 楔形防松垫圈（高振底盘/悬架/关键传感器支架首选）');
    recommendedAntiLoose.push('Spiralock 施必牢防松螺纹 / 全金属锁紧螺母（DIN 980）');
    if (input.paintedOrSoftSurface || input.materialPair.endsWith('_on_al')) {
      recommendedAntiLoose.push('Loctite 243 中强度螺纹胶（铝件/喷漆件慎用锯齿法兰，防啃伤防腐层）');
    } else {
      recommendedAntiLoose.push('Loctite 243 中强度螺纹胶 + 锯齿法兰螺栓（钢结构件适用）');
    }
    alerts.push({
      id: 'rule-din25201-chassis-high',
      severity: 'danger',
      title: '底盘高振工况严禁使用普通开口弹簧垫圈（DIN 127）',
      detail: '依据 DIN 25201 振动防松标准，高振工况下普通弹垫压平后无机械锁紧作用，松脱风险极高。',
      mitigation: '改用 Nord-Lock 楔形垫圈、全金属锁紧螺母或中强度螺纹胶，并在总装工艺卡标注扭矩与防松划线（Torque Seal）。',
    });
  } else if (input.vibration === 'body_medium') {
    recommendedAntiLoose.push('Loctite 243 中强度螺纹胶（可拆卸维护）');
    if (input.serviceFrequency === 'once' && input.tempClass !== 'high') {
      recommendedAntiLoose.push('DIN 985 尼龙嵌入锁紧螺母（仅限非频繁拆装、常温部位）');
    }
    if (!input.paintedOrSoftSurface && !input.materialPair.endsWith('_on_al')) {
      recommendedAntiLoose.push('DIN 6921 六角法兰面螺栓（配锯齿防松时仅限未喷漆钢件）');
    } else {
      recommendedAntiLoose.push('DIN 6921 光面法兰螺栓 + 加大平垫（铝件/喷漆件防啃伤防腐层慎用锯齿法兰）');
    }
  } else {
    recommendedAntiLoose.push('标准平垫（DIN 125 / DIN 9021）+ 规范预紧扭矩');
    if (input.materialPair === 'carbon_steel_on_plastic_insert') {
      recommendedAntiLoose.push('热熔铜螺母（压花滚花嵌件）+ 限位防压溃衬套');
    }
  }

  // 规则 2：频繁拆装或高温工况禁用尼龙锁母与永久螺纹胶
  if (input.serviceFrequency === 'frequent' || input.tempClass === 'high') {
    forbiddenItems.push('DIN 985 尼龙嵌入锁紧螺母（不可复用/高温软化失效）');
    forbiddenItems.push('Loctite 271/272 高强度永久螺纹胶（拆装破坏螺纹）');
    alerts.push({
      id: 'rule-frequent-or-hightemp',
      severity: 'warning',
      title:
        input.tempClass === 'high'
          ? '高温工况禁用尼龙锁母（DIN 985）与普通螺纹胶'
          : '频繁拆装检修位禁用一次性尼龙锁母（DIN 985）',
      detail:
        input.tempClass === 'high'
          ? '尼龙嵌件在 120°C 以上发生热蠕变导致锁紧力衰减。'
          : '尼龙锁母重复拧紧 2–3 次后锁紧扭矩衰减 >50%，检修舱门与快拆雷达罩易松脱。',
      mitigation: '选用 Captive 防脱落松不脱螺钉、四分之一转快锁（Dzus/Southco）或全金属锁紧螺母 + 规范扭矩。',
    });
  }

  // 规则 3：不锈钢 + 不锈钢冷焊咬死（Galling）
  if (input.materialPair === 'ss304_on_ss304' || input.materialPair === 'ss316_on_ss316') {
    alerts.push({
      id: 'rule-ss-galling',
      severity: 'danger',
      title: '不锈钢对拧不锈钢存在「冷焊咬死（Galling）」高风险',
      detail: '同牌号奥氏体不锈钢（304+304 / 316+316）在高速电动拧紧时表面氧化膜破裂，极易发生螺纹粘结咬死甚至拧断。',
      mitigation: '必须涂覆二硫化钼/镍基防卡膏（Anti-Seize），改用异种材质配对（如 A2 螺栓配 A4 螺母或铜嵌件），并将拧紧转速控制在低速（≤ 60 RPM）。',
    });
  }

  // 规则 4：结构承重件强警告 304/316 (A2-70) 不可替代 8.8 / 10.9 碳钢螺栓
  const isStainlessBolt =
    input.materialPair === 'ss304_on_ss304' ||
    input.materialPair === 'ss316_on_ss316' ||
    input.materialPair === 'ss304_on_al' ||
    input.materialPair === 'ss316_on_al';

  if (input.loadClass === 'structural' && isStainlessBolt) {
    forbiddenItems.push('A2-70 / A4-70（304/316）不锈钢螺栓用于主承重结构连接');
    alerts.push({
      id: 'rule-structural-strength',
      severity: 'danger',
      title: '结构承重件严禁用 304/316（A2-70）直接替代 8.8 / 10.9 级高强螺栓',
      detail: 'A2-70 屈服强度仅约 450 MPa（8.8 级为 640 MPa，10.9 级为 900 MPa），且不锈钢韧性/抗剪切裕度不足，在底盘与大悬臂传感器支架上存在断裂风险。',
      mitigation: '主承重位强制采用 8.8 级或 10.9 级碳钢螺栓，并采用达克罗（Dacromet）或锌镍合金涂层满足 720h+ 中性盐雾防腐要求。',
    });
  }

  // 规则 5：不锈钢 + 铝件户外/盐雾电偶腐蚀
  const isStainlessOnAl =
    input.materialPair === 'ss304_on_al' || input.materialPair === 'ss316_on_al';
  if (isStainlessOnAl && (input.environment === 'outdoor_rain' || input.environment === 'salt_spray')) {
    alerts.push({
      id: 'rule-galvanic-corrosion',
      severity: 'warning',
      title: '不锈钢紧固件 + 铝合金基体在户外/盐雾下存在「电偶腐蚀」风险',
      detail: '不锈钢与铝合金存在显著电极电位差，雨水或融雪盐雾形成电解液会加速铝件接触面点蚀、白锈与预紧力松弛。',
      mitigation: '在接触面加装尼龙/EPDM 绝缘垫圈隔离电位，或改用达克罗/锌镍合金碳钢紧固件，并在螺纹与贴合面涂覆防腐密封脂。',
    });
  }

  // 综合推荐规格汇总文案
  let recommendedSpec = '8.8 级达克罗/锌镍合金六角法兰螺栓（DIN 6921）';
  if (input.loadClass === 'structural') {
    recommendedSpec =
      input.vibration === 'chassis_high'
        ? '10.9 级达克罗高强螺栓（DIN 912/933）+ Nord-Lock 楔形防松垫圈'
        : '8.8/10.9 级达克罗或锌镍合金碳钢螺栓（满足高强与耐盐雾双要求）';
  } else if (input.materialPair === 'carbon_steel_on_plastic_insert') {
    recommendedSpec = 'M4–M6 8.8 级镀锌/达克罗螺钉 + 热熔滚花铜螺母 + 金属限位衬套';
  } else if (input.environment === 'salt_spray' && !isStainlessOnAl) {
    recommendedSpec = 'A4-80（316）不锈钢紧固件 + 防卡膏（非主承重防腐位）';
  }

  return {
    recommendedAntiLoose,
    forbiddenItems,
    recommendedSpec,
    alerts,
  };
}
