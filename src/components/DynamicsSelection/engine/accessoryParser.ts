import * as XLSX from 'xlsx';
import type { AccessoryParseResult, LvAccessoryDevice, LvWorkType } from '../types';

// ============================================================================
// 低压用电功耗.xlsx 纯函数解析器与默认 34 项低压设备底表
// ============================================================================

export const MAX_LV_ACCESSORY_DEVICES = 200;

/**
 * 默认 34 项低压设备底表（源自《低压用电功耗.xlsx》Sheet2 第 2–35 行真实数据）。
 * 33 项非空连续功耗逐项加总严格等于 781.821 W（与原表 G36 一致；远光灯*2 的 G17 空白按 0 W 处理）。
 */
export const DEFAULT_LV_ACCESSORY_DEVICES: LvAccessoryDevice[] = [
  {
    id: 'lv-01',
    name: 'ADC',
    subCategory: '10个摄像头、2个雷达、1个IVI、1个OTAmaster、1个蓝牙BT',
    workType: 'continuous',
    ratedWatts: 190,
    dutyCycle: 170 / 190,
    enabled: true,
  },
  {
    id: 'lv-02',
    name: 'CDC',
    subCategory: 'VCU、BCM、1个蓝牙BT',
    workType: 'continuous',
    ratedWatts: 4.2,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-03',
    name: 'BMS',
    workType: 'continuous',
    ratedWatts: 10,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-04',
    name: 'MCU',
    workType: 'continuous',
    ratedWatts: 14.4,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-05',
    name: 'IPU',
    subCategory: 'DCDC、OBC、PDU',
    workType: 'continuous',
    ratedWatts: 18,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-06',
    name: 'EHBI',
    workType: 'intermittent',
    ratedWatts: 810,
    dutyCycle: 0.2,
    enabled: true,
  },
  {
    id: 'lv-07',
    name: 'ESC',
    workType: 'intermittent',
    ratedWatts: 360,
    dutyCycle: 0.2,
    enabled: true,
  },
  {
    id: 'lv-08',
    name: 'EPB',
    subCategory: '静态统计在EHBI&ESC中',
    workType: 'intermittent',
    ratedWatts: 150,
    dutyCycle: 0.05,
    enabled: true,
  },
  {
    id: 'lv-09',
    name: 'EPS电机',
    workType: 'intermittent',
    ratedWatts: 360,
    dutyCycle: 0.1,
    enabled: true,
  },
  {
    id: 'lv-10',
    name: 'EPS控制器',
    workType: 'continuous',
    ratedWatts: 3.484,
    dutyCycle: 0.169 / 3.484,
    enabled: true,
  },
  {
    id: 'lv-11',
    name: '后清洗模块',
    workType: 'intermittent',
    ratedWatts: 60,
    dutyCycle: 0.01,
    enabled: true,
  },
  {
    id: 'lv-12',
    name: '水泵',
    workType: 'intermittent',
    ratedWatts: 80,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-13',
    name: '风扇',
    workType: 'continuous',
    ratedWatts: 120,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-14',
    name: '灯具',
    subCategory: '前位置灯*2+后位置灯*2+牌照灯*2',
    workType: 'intermittent',
    ratedWatts: 19.6,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-15',
    name: '灯具',
    subCategory: '近光灯*2',
    workType: 'intermittent',
    ratedWatts: 26.6,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-16',
    name: '灯具',
    subCategory: '远光灯*2',
    workType: 'intermittent',
    ratedWatts: 50.4,
    dutyCycle: 0,
    enabled: true,
  },
  {
    id: 'lv-17',
    name: '灯具',
    subCategory: '左前转向灯*1+左后转向灯*1+侧转向灯*1',
    workType: 'intermittent',
    ratedWatts: 9.2,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-18',
    name: '灯具',
    subCategory: '右前转向灯*1+右后转向灯*1+侧转向灯*1',
    workType: 'intermittent',
    ratedWatts: 9.2,
    dutyCycle: 0,
    enabled: true,
  },
  {
    id: 'lv-19',
    name: '灯具',
    subCategory: '后雾灯*1',
    workType: 'intermittent',
    ratedWatts: 1.8,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-20',
    name: '灯具',
    subCategory: '制动灯*2+高位制动灯*1',
    workType: 'intermittent',
    ratedWatts: 5.6,
    dutyCycle: 0.05,
    enabled: true,
  },
  {
    id: 'lv-21',
    name: '灯具',
    subCategory: '倒车灯*2',
    workType: 'intermittent',
    ratedWatts: 1.8,
    dutyCycle: 0,
    enabled: true,
  },
  {
    id: 'lv-22',
    name: '灯具',
    subCategory: '货厢照明灯*1',
    workType: 'intermittent',
    ratedWatts: 2,
    dutyCycle: 0,
    enabled: true,
  },
  {
    id: 'lv-23',
    name: '灯具',
    subCategory: '自驾灯*1',
    workType: 'continuous',
    ratedWatts: 5,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-24',
    name: '灯具',
    subCategory: '补光灯*6',
    workType: 'continuous',
    ratedWatts: 3,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-25',
    name: '厢门锁',
    workType: 'intermittent',
    ratedWatts: 60,
    dutyCycle: 0,
    enabled: true,
  },
  {
    id: 'lv-26',
    name: '制动液位传感器',
    workType: 'continuous',
    ratedWatts: 3.6,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-27',
    name: '仪表显示屏',
    workType: 'continuous',
    ratedWatts: 2.4,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-28',
    name: '轮速传感器总成',
    subCategory: '轮速传感器*4',
    workType: 'continuous',
    ratedWatts: 0.672,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-29',
    name: '摩擦片报警器',
    subCategory: '摩擦片报警器*4',
    workType: 'continuous',
    ratedWatts: 4.8,
    dutyCycle: 1,
    enabled: true,
  },
  {
    id: 'lv-30',
    name: '高音盆型电喇叭',
    workType: 'intermittent',
    ratedWatts: 48,
    dutyCycle: 0,
    enabled: true,
  },
  {
    id: 'lv-31',
    name: '急停开关',
    workType: 'intermittent',
    ratedWatts: 0.168,
    dutyCycle: 0,
    enabled: true,
  },
  {
    id: 'lv-32',
    name: '电源开关',
    workType: 'intermittent',
    ratedWatts: 0.168,
    dutyCycle: 0,
    enabled: true,
  },
  {
    id: 'lv-33',
    name: '扬声器',
    workType: 'intermittent',
    ratedWatts: 14.4,
    dutyCycle: 0,
    enabled: true,
  },
  {
    id: 'lv-34',
    name: '其他电器',
    subCategory: 'IG唤醒',
    workType: 'continuous',
    ratedWatts: 10,
    dutyCycle: 1,
    enabled: true,
  },
];

/** 汇总低压设备列表的连续运行功耗（W） */
export function sumLvDevicesContinuousWatts(devices: LvAccessoryDevice[]): number {
  let total = 0;
  for (const device of devices) {
    if (!device.enabled) continue;
    const rated = Number.isFinite(device.ratedWatts) ? Math.max(0, device.ratedWatts) : 0;
    const duty = Number.isFinite(device.dutyCycle)
      ? Math.min(1, Math.max(0, device.dutyCycle))
      : 0;
    total += rated * duty;
  }
  return total;
}

/** 归一化表头文本：去空白、全角括号转半角、转小写 */
function normalizeHeader(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/\s+/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .toLowerCase();
}

function normalizeCellText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw).trim();
}

/**
 * 清洗功率单元格为瓦特（W）：
 * - 纯数值直接返回；
 * - 字符串剥离末尾 W / w / kW（kW 乘以 1000）；
 * - 含 A / mA 等非功率单位（如 "106A"）返回 null，避免误把电流当作功耗。
 */
export function parsePowerWatts(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  const text = String(raw).trim();
  if (!text) return null;

  const match = text.match(/^([+-]?\d+(?:\.\d+)?)\s*(kw|w)?$/i);
  if (!match) return null;

  const num = Number.parseFloat(match[1]);
  if (!Number.isFinite(num)) return null;

  const unit = (match[2] ?? '').toLowerCase();
  return unit === 'kw' ? num * 1000 : num;
}

function parseWorkType(raw: unknown): LvWorkType {
  const text = normalizeCellText(raw);
  if (text.includes('连续') || text.toLowerCase().includes('continuous')) {
    return 'continuous';
  }
  return 'intermittent';
}

function isTotalTerminationRow(nameText: string, subText: string): boolean {
  const combined = `${nameText}${subText}`.replace(/\s+/g, '').toLowerCase();
  return /^(总计|合计|total)/.test(combined);
}

function isSubtotalRow(nameText: string, subText: string): boolean {
  const combined = `${nameText}${subText}`.replace(/\s+/g, '').toLowerCase();
  return combined.includes('小计') || combined.includes('subtotal');
}

interface ColumnMap {
  headerRowIdx: number;
  nameCol: number;
  subCol: number;
  workTypeCol: number;
  maxPowerCol: number;
  ratedCol: number;
  continuousCol: number;
}

function detectColumnsInSheet(rows: unknown[][]): ColumnMap | null {
  const scanLimit = Math.min(5, rows.length);
  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r] ?? [];
    let nameCol = -1;
    let subCol = -1;
    let workTypeCol = -1;
    let maxPowerCol = -1;
    let ratedCol = -1;
    let continuousCol = -1;

    for (let c = 0; c < row.length; c++) {
      const h = normalizeHeader(row[c]);
      if (!h) continue;
      if (nameCol === -1 && h.includes('设备')) {
        nameCol = c;
      } else if (subCol === -1 && (h.includes('小类') || h.includes('子项') || h.includes('明细'))) {
        subCol = c;
      } else if (workTypeCol === -1 && (h.includes('工作类型') || h.includes('使用类型'))) {
        workTypeCol = c;
      } else if (maxPowerCol === -1 && (h.includes('最大功率') || h.includes('峰值功率'))) {
        maxPowerCol = c;
      } else if (ratedCol === -1 && (h.includes('额定功耗') || h.includes('额定功率'))) {
        ratedCol = c;
      } else if (
        continuousCol === -1 &&
        (h.includes('连续运行功耗') || h.includes('连续功耗') || h.includes('平均功耗'))
      ) {
        continuousCol = c;
      }
    }

    if (nameCol !== -1 && (continuousCol !== -1 || ratedCol !== -1)) {
      return {
        headerRowIdx: r,
        nameCol,
        subCol,
        workTypeCol,
        maxPowerCol,
        ratedCol,
        continuousCol,
      };
    }
  }
  return null;
}

/** 将 SheetJS !merges 合并区域的主单元格值向下/向右展开到二维数组 */
function expandMergedCells(sheet: XLSX.WorkSheet, rows: unknown[][]): void {
  const merges = sheet['!merges'];
  if (!merges || merges.length === 0) return;

  for (const merge of merges) {
    const topLeft = rows[merge.s.r]?.[merge.s.c];
    if (topLeft === null || topLeft === undefined || String(topLeft).trim() === '') {
      continue;
    }
    for (let r = merge.s.r; r <= merge.e.r; r++) {
      if (!rows[r]) rows[r] = [];
      for (let c = merge.s.c; c <= merge.e.c; c++) {
        if (r === merge.s.r && c === merge.s.c) continue;
        if (rows[r][c] === null || rows[r][c] === undefined || String(rows[r][c]).trim() === '') {
          rows[r][c] = topLeft;
        }
      }
    }
  }
}

/**
 * 纯函数解析《低压用电功耗.xlsx》工作簿（不依赖 DOM / Tauri API）。
 */
export function parseLvAccessoryWorkbook(buffer: ArrayBuffer): AccessoryParseResult {
  const warnings: string[] = [];
  const errors: string[] = [];

  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(new Uint8Array(buffer), {
      type: 'array',
      cellFormula: false,
      cellNF: false,
    });
  } catch (err) {
    return {
      valid: false,
      sheetName: null,
      devices: [],
      totalContinuousWatts: 0,
      totalRatedWatts: 0,
      warnings,
      errors: [`Excel 文件读取失败：${err instanceof Error ? err.message : String(err)}`],
    };
  }

  let matchedSheetName: string | null = null;
  let matchedRows: unknown[][] = [];
  let cols: ColumnMap | null = null;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: null,
      raw: true,
    });
    const detected = detectColumnsInSheet(rows);
    if (detected) {
      expandMergedCells(sheet, rows);
      matchedSheetName = sheetName;
      matchedRows = rows;
      cols = detected;
      break;
    }
  }

  if (!matchedSheetName || !cols) {
    return {
      valid: false,
      sheetName: null,
      devices: [],
      totalContinuousWatts: 0,
      totalRatedWatts: 0,
      warnings,
      errors: ['未在任意工作表首 5 行中找到包含「设备」及「连续运行功耗/额定功耗」的表头'],
    };
  }

  const devices: LvAccessoryDevice[] = [];
  let lastParentName = '';
  let totalRatedWatts = 0;

  for (let r = cols.headerRowIdx + 1; r < matchedRows.length; r++) {
    const row = matchedRows[r] ?? [];
    const rawName = normalizeCellText(row[cols.nameCol]);
    const rawSub = cols.subCol !== -1 ? normalizeCellText(row[cols.subCol]) : '';

    // 遇表尾总计/合计/Total 行立即终止扫描，避免解析尾部备注/空续行（如第 37-38 行）
    if (isTotalTerminationRow(rawName, rawSub)) {
      break;
    }
    if (isSubtotalRow(rawName, rawSub)) {
      continue;
    }

    const maxW = cols.maxPowerCol !== -1 ? parsePowerWatts(row[cols.maxPowerCol]) : null;
    const ratedW = cols.ratedCol !== -1 ? parsePowerWatts(row[cols.ratedCol]) : null;
    const continuousW =
      cols.continuousCol !== -1 ? parsePowerWatts(row[cols.continuousCol]) : null;

    // 跳过全空行及三项功耗列全空的行
    if (!rawName && !rawSub) {
      continue;
    }
    if (maxW === null && ratedW === null && continuousW === null) {
      continue;
    }

    // 父设备向下继承：A 列非空则更新；A 列空且 B 列非空则继承上一父设备
    let resolvedName = rawName;
    if (resolvedName) {
      lastParentName = resolvedName;
    } else if (rawSub && lastParentName) {
      resolvedName = lastParentName;
    } else {
      resolvedName = rawSub || `未命名设备_${r + 1}`;
    }

    if (devices.length >= MAX_LV_ACCESSORY_DEVICES) {
      warnings.push(`设备条目超过 ${MAX_LV_ACCESSORY_DEVICES} 条上限，后续行已截断`);
      break;
    }

    const workType: LvWorkType =
      cols.workTypeCol !== -1 ? parseWorkType(row[cols.workTypeCol]) : 'intermittent';

    let finalRatedW = ratedW !== null ? Math.max(0, ratedW) : 0;
    let finalDutyCycle = 0;

    if (continuousW !== null) {
      // 第一优先级：以连续运行功耗列为准，压过工作类型文本
      const safeContinuous = Math.max(0, continuousW);
      if (finalRatedW > 0) {
        finalDutyCycle = Math.min(1, Math.max(0, safeContinuous / finalRatedW));
        if (safeContinuous > finalRatedW + 1e-6) {
          finalRatedW = safeContinuous;
          finalDutyCycle = 1;
          warnings.push(
            `第 ${r + 1} 行「${resolvedName}${rawSub ? ` / ${rawSub}` : ''}」连续功耗大于额定功耗，已按连续功耗校准额定值`,
          );
        }
      } else {
        finalRatedW = safeContinuous;
        finalDutyCycle = safeContinuous > 0 ? 1 : 0;
      }
    } else if (cols.continuousCol !== -1) {
      // 存在连续功耗列但该行单元格为空白（如 G17 远光灯*2）：按 0 W 处理并告警
      finalDutyCycle = 0;
      warnings.push(
        `第 ${r + 1} 行「${resolvedName}${rawSub ? ` / ${rawSub}` : ''}」连续运行功耗为空，已按 0 W（占空比 0%）处理`,
      );
    } else {
      // 表中无连续功耗列时，退化为按工作类型推导
      finalDutyCycle = workType === 'continuous' ? 1 : 0;
    }

    totalRatedWatts += finalRatedW;
    devices.push({
      id: `lv-import-${devices.length + 1}`,
      name: resolvedName,
      ...(rawSub ? { subCategory: rawSub } : {}),
      workType,
      ratedWatts: finalRatedW,
      dutyCycle: finalDutyCycle,
      enabled: true,
    });
  }

  const totalContinuousWatts = sumLvDevicesContinuousWatts(devices);

  if (devices.length === 0) {
    errors.push(`工作表「${matchedSheetName}」中未解析到有效的低压设备功耗行`);
  }

  return {
    valid: errors.length === 0,
    sheetName: matchedSheetName,
    devices,
    totalContinuousWatts,
    totalRatedWatts,
    warnings,
    errors,
  };
}
