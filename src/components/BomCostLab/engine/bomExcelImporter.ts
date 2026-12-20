// ============================================================================
// VPW Phase 1「整车 BOM」Excel 智能导入引擎
// 严格兼容真实业务表结构（如 P01项目BOM整理.xlsx：多 Sheet、R1 合并标题 + R2 表头、
// 纵向合并单元格打包价 H50:H67/I50:I67/J50:J67、无表头 K 列备注、E 列状态与属性、
// 公式缓存为空回退待核价、尾部空行自动跳过）
// ============================================================================

import * as XLSX from 'xlsx';
import type {
  BomLineItem,
  BomPartType,
  ExcelColumnMapping,
  ExcelParsedSheet,
  ExcelSheetRole,
  ExcelWorkbookParseResult,
} from '../types';
import {
  buildCanonicalKey,
  DEFAULT_TAX_RATE,
  normalizeLineItemStatus,
  normalizeTaxedToUntaxed,
} from './bomEngine';

export interface ExcelImportOptions {
  /** Excel 内价格口径：true 表示表内价格为含税价（需除 1+sourceTaxRate 转不含税） */
  sourcePricesAreTaxed?: boolean;
  /** 来源税率，默认 0.13 */
  sourceTaxRate?: number;
}

interface VerticalMergeInfo {
  startRow: number;
  endRow: number;
  col: number;
  groupKey: string;
}

const HEADER_SYNONYMS: Record<keyof ExcelColumnMapping, string[]> = {
  subsystemCol: ['子系统', '一级系统', '系统分类', '分类', '模块', '类别', '一级分类', '所属系统', '大类'],
  nameCol: ['中文名称', '零件名称', '物料名称', '零部件名称', '零件', '品名', '名称', '项目名称', '部件名称', '物料'],
  specCol: ['型号规格', '规格型号', '零部件编号', '物料编号', '图号', '料号', '型号', '规格', '品牌型号', '配置说明', '技术参数', '参数', '品牌'],
  supplierCol: ['供应商', '厂家', '厂商', '供方', '品牌/厂家'],
  partTypeCol: ['备注/状态', '零件属性', '物料属性', '属性', '类型', '采购方式', '状态', '状态/属性', '零件类型', '自制/外购', '加工方式'],
  quantityCol: ['单车用量', '用量', '数量', '单车数量', '台套数', 'qty'],
  unitCol: ['单位', '计量单位', 'unit'],
  unitQuoteCol: ['零部件报价', '含税单价', '单价', '报价单价', '未税单价', '不含税单价', '采购单价', '核价单价', '最新单价', '供应商报价', '报价'],
  subtotalQuoteCol: ['单车当前成本', '当前成本', '含税总价', '总价', '小计', '金额', '合计金额', '含税小计', '含税金额', '未税金额', '不含税总价', '报价小计', '报价总计'],
  unitTargetCol: ['项目分解目标价', '目标单价', '目标价', '单车目标成本', '目标总价', '目标成本', '期望价', '含税目标价'],
  weightCol: ['单重', '重量', '单件重量', '自重', 'weight', 'kg'],
  powerCol: ['功耗', '额定功耗', '功率', '额定功率', 'power', 'w'],
  remarkCol: ['备注', '说明', '沟通记录', '沟通备注', '核价备注', 'remark', 'note'],
};

const SUMMARY_KEYWORDS = ['合计', '总计', '总价汇总', '整车合计', '小计', '合计金额', '汇总', '含税总计', '未税总计'];

const CANCELLED_KEYWORDS = ['取消', '作废', '删除', '已取消', '暂不采购', '不需要', '停用', '移除'];

function cleanCellText(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).replace(/\r?\n/g, ' ').trim();
}

function parseNumericCell(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  if (typeof val === 'string') {
    const cleaned = val
      .replace(/[¥￥$,，\s元块台个套]/g, '')
      .replace(/万$/g, '');
    if (!cleaned) return null;
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return null;
    if (/万\s*$/.test(val.trim())) {
      return n * 10000;
    }
    return n;
  }
  return null;
}

/** 共享单元格读取器：区分真实数值、空值与「公式存在但缓存值为空」 */
function readCellNumberWithFormulaCheck(
  ws: XLSX.WorkSheet,
  rowIdx: number,
  colIdx: number | null,
  rawVal: unknown,
): { value: number | null; formulaCacheMissing: boolean } {
  if (colIdx === null || colIdx < 0) {
    return { value: null, formulaCacheMissing: false };
  }
  const parsed = parseNumericCell(rawVal);
  if (parsed !== null) {
    return { value: parsed, formulaCacheMissing: false };
  }
  const addr = XLSX.utils.encode_cell({ r: rowIdx, c: colIdx });
  const cell = ws[addr] as XLSX.CellObject | undefined;
  if (cell && cell.f && (cell.v === undefined || cell.v === null || cell.v === '')) {
    return { value: null, formulaCacheMissing: true };
  }
  return { value: null, formulaCacheMissing: false };
}

function detectSheetRole(sheetName: string): ExcelSheetRole {
  const name = sheetName.trim().toLowerCase();
  if (/沟通|谈判|纪要|历史|价格表|报价轮次/.test(name)) return 'price_negotiation';
  if (/目标价|目标成本|target/.test(name)) return 'target_price';
  if (/bom|清单|明细|物料|成本/.test(name)) return 'bom_detail';
  return 'unknown';
}

function matchHeaderColumn(headerText: string, synonyms: string[]): number {
  const norm = headerText.trim().toLowerCase().replace(/\s+/g, '');
  if (!norm) return 0;
  // 1 级：精确匹配
  for (const syn of synonyms) {
    if (norm === syn.toLowerCase()) return 3;
  }
  // 2 级：前缀或包含匹配
  for (const syn of synonyms) {
    if (norm.includes(syn.toLowerCase())) return 2;
  }
  // 3 级：宽松关键词包含
  for (const syn of synonyms) {
    if (syn.length >= 2 && syn.toLowerCase().includes(norm) && norm.length >= 2) return 1;
  }
  return 0;
}

function detectHeaderAndMapping(rows: unknown[][]): {
  headerRowIndex: number;
  headers: string[];
  mapping: ExcelColumnMapping;
} {
  const maxScan = Math.min(rows.length, 12);
  let bestRowIdx = 0;
  let bestScore = -1;
  let bestMapping: ExcelColumnMapping = {
    subsystemCol: null,
    nameCol: null,
    specCol: null,
    supplierCol: null,
    partTypeCol: null,
    quantityCol: null,
    unitCol: null,
    unitQuoteCol: null,
    subtotalQuoteCol: null,
    unitTargetCol: null,
    weightCol: null,
    powerCol: null,
    remarkCol: null,
  };

  const keys = Object.keys(HEADER_SYNONYMS) as Array<keyof ExcelColumnMapping>;

  for (let r = 0; r < maxScan; r++) {
    const row = rows[r] ?? [];
    const candidateMapping: ExcelColumnMapping = {
      subsystemCol: null,
      nameCol: null,
      specCol: null,
      supplierCol: null,
      partTypeCol: null,
      quantityCol: null,
      unitCol: null,
      unitQuoteCol: null,
      subtotalQuoteCol: null,
      unitTargetCol: null,
      weightCol: null,
      powerCol: null,
      remarkCol: null,
    };
    const usedCols = new Set<number>();
    let rowScore = 0;
    let matchedCols = 0;

    // 优先匹配区分度高的列（name / unitQuote / subtotalQuote / quantity / subsystem）
    for (const key of keys) {
      let topCol: number | null = null;
      let topScore = 0;
      for (let c = 0; c < row.length; c++) {
        if (usedCols.has(c)) continue;
        const text = cleanCellText(row[c]);
        if (!text) continue;
        const sc = matchHeaderColumn(text, HEADER_SYNONYMS[key]);
        if (sc > topScore) {
          topScore = sc;
          topCol = c;
        }
      }
      if (topCol !== null && topScore > 0) {
        candidateMapping[key] = topCol;
        usedCols.add(topCol);
        rowScore += topScore;
        matchedCols += 1;
      }
    }

    // 至少命中 2 个有效表头列才视为候选表头
    if (matchedCols >= 2 && rowScore > bestScore) {
      bestScore = rowScore;
      bestRowIdx = r;
      bestMapping = candidateMapping;
    }
  }

  const headerRow = rows[bestRowIdx] ?? [];
  const headers = headerRow.map((cell, idx) => cleanCellText(cell) || `列 ${XLSX.utils.encode_col(idx)}`);

  // 无表头末列（如 Col K）备注嗅探：若未匹配到 remarkCol，且紧邻有效表头右侧一列存在非空长文本，则自动挂载为 remarkCol
  if (bestMapping.remarkCol === null) {
    const maxDataCols = Math.max(
      headerRow.length,
      ...rows.slice(bestRowIdx + 1, bestRowIdx + 60).map((r) => (r ? r.length : 0)),
    );
    const rightmostMapped = Math.max(
      -1,
      ...Object.values(bestMapping).filter((v): v is number => typeof v === 'number'),
    );
    for (let c = rightmostMapped + 1; c < maxDataCols; c++) {
      let textHits = 0;
      for (let r = bestRowIdx + 1; r < Math.min(rows.length, bestRowIdx + 80); r++) {
        const val = cleanCellText(rows[r]?.[c]);
        if (val.length >= 2 && Number.isNaN(Number(val))) {
          textHits += 1;
        }
      }
      if (textHits >= 1) {
        bestMapping.remarkCol = c;
        while (headers.length <= c) {
          headers.push(`列 ${XLSX.utils.encode_col(headers.length)}`);
        }
        headers[c] = `${headers[c]}（嗅探备注）`;
        break;
      }
    }
  }

  return { headerRowIndex: bestRowIdx, headers, mapping: bestMapping };
}

function inferPartTypeAndCancelled(rawText: string): { partType: BomPartType; isCancelled: boolean } {
  const t = rawText.trim();
  const isCancelled = CANCELLED_KEYWORDS.some((kw) => t.includes(kw));
  if (/开模|定制|自制|钣金|注塑|吸塑|机加|压铸/.test(t)) {
    return { partType: 'custom_molded', isCancelled };
  }
  if (/标准件|紧固件|螺丝|螺母|垫片/.test(t)) {
    return { partType: 'standard', isCancelled };
  }
  if (/辅材|耗材|胶水|扎带|线管|密封/.test(t)) {
    return { partType: 'consumable', isCancelled };
  }
  if (/外购|采购|成品|外协/.test(t)) {
    return { partType: 'purchased', isCancelled };
  }
  return { partType: 'purchased', isCancelled };
}

function inferSubsystemByName(name: string, fallback: string): string {
  if (fallback) return fallback;
  if (/底盘|转向|制动|悬架|电机|电驱|车桥|轮毂|轮胎/.test(name)) return '线控底盘';
  if (/雷达|相机|摄像头|镜头|定位|惯导|imu|rtk|超声波|传感器/.test(name)) return '感知硬件';
  if (/域控|计算|工控机|orin|显卡|主板|tbox|t-box|网关|路由器|交换机/.test(name)) return '算力域控';
  if (/电池|电芯|bms|充电机|pdu|高压|dc-dc|dcdc/.test(name)) return '三电电池';
  if (/车身|货箱|包围|保险杠|盖板|外壳|支架|骨架|顶盖|吸塑|钣金/.test(name)) return '车身覆盖件';
  if (/线束|插头|接插件|开关|灯|屏|扬声器|喇叭/.test(name)) return '低压线束';
  if (/螺丝|螺母|标准件|辅材|密封条|胶/.test(name)) return '辅材标准件';
  return '其他';
}

function parseNegotiationSheet(rows: unknown[][]): ExcelParsedSheet['negotiationRounds'] {
  const results: ExcelParsedSheet['negotiationRounds'] = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const texts = row.map(cleanCellText).filter(Boolean);
    if (texts.length === 0) continue;

    // 查找本行中像价格（> 1000 元）的数字
    let priceCandidate: number | undefined;
    let dateCandidate: string | undefined;
    for (const cell of row) {
      const txt = cleanCellText(cell);
      if (!dateCandidate && /\d{4}[-/.年]\d{1,2}([-/.月]\d{1,2})?/.test(txt)) {
        dateCandidate = txt;
      }
      const num = parseNumericCell(cell);
      if (num !== null && num >= 1000) {
        priceCandidate = num;
      }
    }

    if (priceCandidate !== undefined) {
      const label = texts[0] && texts[0].length <= 40 ? texts[0] : `沟通轮次 #${results.length + 1}`;
      results.push({
        name: label,
        date: dateCandidate,
        lumpSumTaxed: priceCandidate,
        note: texts.slice(1).join(' / ') || undefined,
      });
    }
  }
  return results;
}

/**
 * 解析整个 Excel 工作簿（ArrayBuffer / Uint8Array）
 * 返回各 Sheet 的角色、表头映射、打包组统计、BOM 明细及目标价索引。
 */
export function parseBomExcelWorkbook(
  data: ArrayBuffer | Uint8Array,
  fileName: string,
  options: ExcelImportOptions = {},
): ExcelWorkbookParseResult {
  const sourcePricesAreTaxed = options.sourcePricesAreTaxed ?? true;
  const sourceTaxRate = options.sourceTaxRate ?? DEFAULT_TAX_RATE;
  const toUntaxed = (v: number | null): number | null => {
    if (v === null) return null;
    return sourcePricesAreTaxed ? normalizeTaxedToUntaxed(v, sourceTaxRate) : v;
  };

  const workbook = XLSX.read(data, { type: 'array', cellFormula: true, cellDates: false });
  const sheets: ExcelParsedSheet[] = [];
  const targetPriceLookup: Record<string, number> = {};

  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    if (!ws) continue;

    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: null,
      range: 0,
    });

    const role = detectSheetRole(sheetName);
    const { headerRowIndex, headers, mapping } = detectHeaderAndMapping(rawRows);
    const warnings: string[] = [];

    if (role === 'price_negotiation') {
      const negotiationRounds = parseNegotiationSheet(rawRows);
      sheets.push({
        sheetName,
        role,
        headerRowIndex,
        headers,
        mapping,
        items: [],
        negotiationRounds,
        warnings:
          negotiationRounds.length > 0
            ? [`从「${sheetName}」识别到 ${negotiationRounds.length} 条历史报价沟通记录。`]
            : [],
        mergedPackageGroupCount: 0,
        formulaMissingCount: 0,
        validRowCount: negotiationRounds.length,
      });
      continue;
    }

    // 扫描 ws['!merges']，提取价格/小计/目标价列的纵向合并区（如 H50:H67 / I50:I67 / J50:J67）
    const merges = ws['!merges'] ?? [];
    const priceCols = new Set<number>(
      [mapping.unitQuoteCol, mapping.subtotalQuoteCol, mapping.unitTargetCol].filter(
        (c): c is number => typeof c === 'number',
      ),
    );
    const verticalPriceMerges: VerticalMergeInfo[] = [];
    const rowSpanToGroupId = new Map<string, string>();
    let mergeGroupSeq = 0;

    // 同步提取子系统列的纵向合并（用于向下填充子系统名）
    const subsystemFillByRow = new Map<number, string>();

    for (const m of merges) {
      if (m.e.r <= m.s.r) continue; // 仅关注跨行纵向合并
      if (m.s.r <= headerRowIndex) continue; // 跳过表头或标题合并（如 A1:J1）

      if (mapping.subsystemCol !== null && m.s.c <= mapping.subsystemCol && m.e.c >= mapping.subsystemCol) {
        const topVal = cleanCellText(rawRows[m.s.r]?.[mapping.subsystemCol]);
        if (topVal) {
          for (let r = m.s.r; r <= m.e.r; r++) {
            subsystemFillByRow.set(r, topVal);
          }
        }
      }

      if (m.s.c === m.e.c && priceCols.has(m.s.c)) {
        const spanKey = `${m.s.r}:${m.e.r}`;
        let groupId = rowSpanToGroupId.get(spanKey);
        if (!groupId) {
          mergeGroupSeq += 1;
          groupId = `pkg-${sheetName.slice(0, 6)}-${mergeGroupSeq}`;
          rowSpanToGroupId.set(spanKey, groupId);
        }
        verticalPriceMerges.push({
          startRow: m.s.r,
          endRow: m.e.r,
          col: m.s.c,
          groupKey: groupId,
        });
      }
    }

    // 按行索引查询是否属于价格打包合并区
    const findPriceMergeForRow = (rowIdx: number): { groupId: string; startRow: number; endRow: number } | null => {
      for (const vm of verticalPriceMerges) {
        if (rowIdx >= vm.startRow && rowIdx <= vm.endRow) {
          return { groupId: vm.groupKey, startRow: vm.startRow, endRow: vm.endRow };
        }
      }
      return null;
    };

    const items: BomLineItem[] = [];
    const groupMasterAssigned = new Set<string>();
    let lastSubsystem = '';
    let formulaMissingCount = 0;
    let skippedBlankRows = 0;

    for (let r = headerRowIndex + 1; r < rawRows.length; r++) {
      const row = rawRows[r] ?? [];
      // 跳过全空尾行（例如 R206）
      const hasAnyContent = row.some((cell) => cleanCellText(cell) !== '');
      if (!hasAnyContent) {
        skippedBlankRows += 1;
        continue;
      }

      const rawName = mapping.nameCol !== null ? cleanCellText(row[mapping.nameCol]) : '';
      const rawSubsystem =
        subsystemFillByRow.get(r) ??
        (mapping.subsystemCol !== null ? cleanCellText(row[mapping.subsystemCol]) : '');
      if (rawSubsystem) {
        lastSubsystem = rawSubsystem;
      }

      // 跳过汇总/合计行
      const combinedHead = `${rawSubsystem} ${rawName}`.trim();
      if (!rawName && SUMMARY_KEYWORDS.some((kw) => combinedHead.includes(kw))) {
        continue;
      }
      if (SUMMARY_KEYWORDS.some((kw) => rawName === kw || rawName.startsWith(kw))) {
        continue;
      }
      // 无零件名也无规格的行跳过
      const rawSpec = mapping.specCol !== null ? cleanCellText(row[mapping.specCol]) : '';
      if (!rawName && !rawSpec) continue;

      const name = rawName || rawSpec;
      const subsystem = inferSubsystemByName(name, rawSubsystem || lastSubsystem);
      const supplier = mapping.supplierCol !== null ? cleanCellText(row[mapping.supplierCol]) || undefined : undefined;
      const partTypeRaw = mapping.partTypeCol !== null ? cleanCellText(row[mapping.partTypeCol]) : '';
      const remark = mapping.remarkCol !== null ? cleanCellText(row[mapping.remarkCol]) || undefined : undefined;
      const { partType, isCancelled: cancelledInType } = inferPartTypeAndCancelled(partTypeRaw);
      const cancelledInRemark = remark ? CANCELLED_KEYWORDS.some((kw) => remark.includes(kw)) : false;
      const isCancelled = cancelledInType || cancelledInRemark;

      const qtyRaw = mapping.quantityCol !== null ? parseNumericCell(row[mapping.quantityCol]) : null;
      const quantity = qtyRaw !== null && qtyRaw > 0 ? qtyRaw : 1;
      const unit = (mapping.unitCol !== null ? cleanCellText(row[mapping.unitCol]) : '') || '个';

      const weightRaw = mapping.weightCol !== null ? parseNumericCell(row[mapping.weightCol]) : null;
      const powerRaw = mapping.powerCol !== null ? parseNumericCell(row[mapping.powerCol]) : null;

      const priceMerge = findPriceMergeForRow(r);
      let rowFormulaMissing = false;

      if (priceMerge) {
        const isMaster = !groupMasterAssigned.has(priceMerge.groupId);
        if (isMaster) {
          groupMasterAssigned.add(priceMerge.groupId);
          // 从合并区首行读取打包总报价与打包总目标价（优先 subtotalQuoteCol，其次 unitQuoteCol）
          const subRead = readCellNumberWithFormulaCheck(
            ws,
            priceMerge.startRow,
            mapping.subtotalQuoteCol,
            rawRows[priceMerge.startRow]?.[mapping.subtotalQuoteCol ?? -1],
          );
          const unitRead = readCellNumberWithFormulaCheck(
            ws,
            priceMerge.startRow,
            mapping.unitQuoteCol,
            rawRows[priceMerge.startRow]?.[mapping.unitQuoteCol ?? -1],
          );
          const targetRead = readCellNumberWithFormulaCheck(
            ws,
            priceMerge.startRow,
            mapping.unitTargetCol,
            rawRows[priceMerge.startRow]?.[mapping.unitTargetCol ?? -1],
          );

          const rawPkgQuote = subRead.value ?? unitRead.value;
          const rawPkgTarget = targetRead.value;
          if ((subRead.formulaCacheMissing || unitRead.formulaCacheMissing) && rawPkgQuote === null) {
            rowFormulaMissing = true;
            formulaMissingCount += 1;
          }

          const masterItem = normalizeLineItemStatus({
            id: `imp-${sheetName}-${r + 1}`,
            canonicalKey: buildCanonicalKey(subsystem, name, rawSpec || undefined),
            subsystem,
            name,
            spec: rawSpec || undefined,
            supplier,
            partType,
            quantity,
            unit,
            pricingMode: 'package_master',
            packageGroupId: priceMerge.groupId,
            packageTotalQuoteUntaxed: toUntaxed(rawPkgQuote),
            packageTotalTargetUntaxed: toUntaxed(rawPkgTarget),
            unitQuotePriceUntaxed: null,
            unitTargetPriceUntaxed: null,
            unitWeightKg: weightRaw,
            unitPowerW: powerRaw,
            status: isCancelled ? 'cancelled' : 'active',
            remark,
            formulaCacheMissing: rowFormulaMissing || undefined,
            sourceRowIndex: r + 1,
          });
          items.push(masterItem);
        } else {
          const memberItem: BomLineItem = {
            id: `imp-${sheetName}-${r + 1}`,
            canonicalKey: buildCanonicalKey(subsystem, name, rawSpec || undefined),
            subsystem,
            name,
            spec: rawSpec || undefined,
            supplier,
            partType,
            quantity,
            unit,
            pricingMode: 'package_member',
            packageGroupId: priceMerge.groupId,
            unitQuotePriceUntaxed: null,
            unitTargetPriceUntaxed: null,
            unitWeightKg: weightRaw,
            unitPowerW: powerRaw,
            status: isCancelled ? 'cancelled' : 'active',
            remark,
            sourceRowIndex: r + 1,
          };
          items.push(memberItem);
        }
        continue;
      }

      // 独立单价行
      const unitRead = readCellNumberWithFormulaCheck(
        ws,
        r,
        mapping.unitQuoteCol,
        mapping.unitQuoteCol !== null ? row[mapping.unitQuoteCol] : null,
      );
      const subRead = readCellNumberWithFormulaCheck(
        ws,
        r,
        mapping.subtotalQuoteCol,
        mapping.subtotalQuoteCol !== null ? row[mapping.subtotalQuoteCol] : null,
      );
      const targetRead = readCellNumberWithFormulaCheck(
        ws,
        r,
        mapping.unitTargetCol,
        mapping.unitTargetCol !== null ? row[mapping.unitTargetCol] : null,
      );

      let unitPriceRaw = unitRead.value;
      if (unitPriceRaw === null && subRead.value !== null && quantity > 0) {
        unitPriceRaw = subRead.value / quantity;
      }
      if ((unitRead.formulaCacheMissing || subRead.formulaCacheMissing) && unitPriceRaw === null) {
        rowFormulaMissing = true;
        formulaMissingCount += 1;
      }

      const unitQuotePriceUntaxed = toUntaxed(unitPriceRaw);
      const unitTargetPriceUntaxed = toUntaxed(targetRead.value);

      const lineItem = normalizeLineItemStatus({
        id: `imp-${sheetName}-${r + 1}`,
        canonicalKey: buildCanonicalKey(subsystem, name, rawSpec || undefined),
        subsystem,
        name,
        spec: rawSpec || undefined,
        supplier,
        partType,
        quantity,
        unit,
        pricingMode: 'unit',
        unitQuotePriceUntaxed,
        unitTargetPriceUntaxed,
        unitWeightKg: weightRaw,
        unitPowerW: powerRaw,
        status: isCancelled ? 'cancelled' : 'active',
        remark,
        formulaCacheMissing: rowFormulaMissing || undefined,
        sourceRowIndex: r + 1,
      });

      items.push(lineItem);

      // 如果是目标价表，同步收集目标价查找表（按规范名索引）
      if (role === 'target_price') {
        const targetCandidate = unitTargetPriceUntaxed ?? unitQuotePriceUntaxed;
        if (targetCandidate !== null) {
          targetPriceLookup[buildCanonicalKey('', name)] = targetCandidate;
        }
      }
    }

    const mergedPackageGroupCount = rowSpanToGroupId.size;
    if (mergedPackageGroupCount > 0) {
      warnings.push(`识别到 ${mergedPackageGroupCount} 组纵向合并单元格打包报价（已自动归组为主行 + 子行）。`);
    }
    if (formulaMissingCount > 0) {
      warnings.push(
        `检测到 ${formulaMissingCount} 行公式单元格无缓存结果，已安全回退为「待核价」状态，请在台账中核对或用 Excel 重新保存。`,
      );
    }
    if (skippedBlankRows > 5) {
      warnings.push(`已自动跳过 ${skippedBlankRows} 行空行/尾部空白行。`);
    }

    sheets.push({
      sheetName,
      role,
      headerRowIndex,
      headers,
      mapping,
      items,
      negotiationRounds: [],
      warnings,
      mergedPackageGroupCount,
      formulaMissingCount,
      validRowCount: items.length,
    });
  }

  const recommendedBomSheet =
    sheets.find((s) => s.role === 'bom_detail' && s.items.length > 0)?.sheetName ??
    sheets.slice().sort((a, b) => b.items.length - a.items.length)[0]?.sheetName ??
    null;

  const recommendedTargetSheet =
    sheets.find((s) => s.role === 'target_price' && s.items.length > 0)?.sheetName ?? null;

  const recommendedNegotiationSheet =
    sheets.find((s) => s.role === 'price_negotiation' && s.negotiationRounds.length > 0)?.sheetName ?? null;

  return {
    fileName,
    sheets,
    recommendedBomSheet,
    recommendedTargetSheet,
    recommendedNegotiationSheet,
    targetPriceLookup,
  };
}

/** 将目标价表索引合并补全到 BOM 明细（仅填充原行为空的目标价，不覆盖已有目标价） */
export function mergeTargetPriceLookup(
  items: BomLineItem[],
  targetPriceLookup: Record<string, number>,
): { items: BomLineItem[]; matchedCount: number } {
  let matchedCount = 0;
  const merged = items.map((item) => {
    if (item.pricingMode === 'package_member') return item;
    if (
      item.pricingMode === 'package_master' &&
      item.packageTotalTargetUntaxed !== null &&
      item.packageTotalTargetUntaxed !== undefined
    ) {
      return item;
    }
    if (
      item.pricingMode === 'unit' &&
      item.unitTargetPriceUntaxed !== null &&
      item.unitTargetPriceUntaxed !== undefined
    ) {
      return item;
    }

    const hit = targetPriceLookup[buildCanonicalKey('', item.name)];
    if (hit === undefined) return item;
    matchedCount += 1;
    if (item.pricingMode === 'package_master') {
      return { ...item, packageTotalTargetUntaxed: hit };
    }
    return { ...item, unitTargetPriceUntaxed: hit };
  });

  return { items: merged, matchedCount };
}
