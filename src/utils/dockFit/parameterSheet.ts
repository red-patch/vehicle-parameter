import { siteDefaults, truckDefaults, motionDefaults } from './ramp';
import { doorDefaults } from './rearDoor';
import { invalidCut } from './notch';
import { getFieldQuality } from './kinematics';
import { armAngle, liftFromAngle, withBridge } from './linkage';
import { cloneScenario } from './presets';
import { groups } from './surveyFields';
import type { DockFitScenario, FreeDebugOverrides, DataQuality } from './types';

const qualityNames = { estimated: '估算', measured: '实测', unknown: '未知' };
const fields = groups.flatMap(([, rows]) => rows);
const defaults: Record<string, number | boolean | string | null> = {
  ...Object.fromEntries(
    Object.entries({
      bay: siteDefaults,
      vehicle: { ...truckDefaults, ...doorDefaults },
      tailgate: motionDefaults,
    }).flatMap(([group, values]) => Object.entries(values).map(([k, v]) => [group + '.' + k, v])),
  ),
  'tailgate.stowedPitchDeg': -90,
  'tailgate.deployLiftMm': -160,
  'tailgate.approachPitchDeg': -22,
  'tailgate.manualLanding': false,
  'tailgate.notchShape': 'none',
  'tailgate.leftCutMm': 0,
  'tailgate.rightCutMm': 0,
  'tailgate.leftDepthMm': 0,
  'tailgate.rightDepthMm': 0,
  'tailgate.notchMarginMm': 0,
};
function target(s: DockFitScenario, path: string) {
  const [group, key] = path.split('.');
  const obj = key ? s[group as keyof DockFitScenario] : s;
  return { obj: obj as Record<string, unknown>, key: key || group };
}
function read(s: DockFitScenario, path: string) {
  const { obj, key } = target(s, path);
  return obj[key] ?? defaults[path] ?? null;
}
function show(value: unknown, format: (typeof fields)[number][3] = 'mm') {
  if (value === null) return '待测';
  if (typeof format === 'object') return Object.keys(format).find((k) => format[k] === value) ?? '';
  if (format === '文本') return JSON.stringify(value);
  return String(value) + ' ' + format;
}
export function debugSheet(
  s: DockFitScenario,
  d: Omit<Required<FreeDebugOverrides>, 'doorOpenAngleDeg'> & { doorOpenAngleDeg?: number },
) {
  const next = cloneScenario(s);
  for (const [path, v] of Object.entries({
    'vehicle.parkingDistanceMm': d.parkingDistanceMm,
    'vehicle.lateralOffsetMm': d.lateralOffsetMm,
    'vehicle.yawDeg': d.yawDeg,
    'deck.pitchDeg': d.deckPitchDeg,
    'lip.flipAngleDeg': d.lipFlipAngleDeg,
    'tailgate.liftOffsetMm': d.tailgateLiftOffsetMm,
    'tailgate.pitchDeg': d.tailgatePitchDeg,
  })) {
    const { obj, key } = target(next, path);
    if (obj[key] != null && obj[key] !== v) {
      obj[key] = v;
      next.fieldMeta[path] = { quality: 'estimated' };
    }
  }
  return next;
}
const ribKeys = ['yCenterMm', 'widthMm', 'heightMm', 'xStartFromRootMm', 'xEndFromRootMm'] as const;
function ribs(s: DockFitScenario) {
  return s.tailgate.ribs.map((r) => ribKeys.map((k) => r[k]).join(', ')).join(' / ') || '无';
}
export function formatSheet(s: DockFitScenario) {
  const lines = [
    '# 月台适配 · 测量清单 V1',
    '# 从仓内面向车辆，固定前沿为 X 零点，向车为正。横偏向左为正，高度从停车地面起量。',
    '# 改等号后的值，可只贴改动行。保留单位，实测后将 [估算] 改为 [实测]。待测表示清空可选值。承载勾选仅反映场景设置，须另查设备资料。',
  ];
  for (const [title, rows] of groups) {
    if (s.scenarioType === 'E_direct_floor' && rows.some(([path]) => path.startsWith('tailgate.'))) continue;
    lines.push('', '【' + title + '】');
    for (const [path, label, guide, fmt = 'mm'] of rows) {
      if (s.scenarioType === 'E_direct_floor' && ['strategy', 'vehicle.doorPrepTailgatePitchDeg', 'vehicle.doorSafetyMarginMm'].includes(path)) continue;
      const v = read(s, path);
      const numeric = typeof fmt === 'string' && fmt !== '文本';
      const tag = numeric && v !== null ? ' [' + qualityNames[getFieldQuality(s, path)] + ']' : '';
      const note = typeof fmt === 'object' ? Object.keys(fmt).join(' / ') + ' · ' + guide : guide;
      const unit = v === null ? '（' + fmt + '）' : '';
      lines.push(label + ' = ' + show(v, fmt) + tag + '  # ' + note + unit);
      if (path === 'tailgate.liftOffsetMm' && s.tailgate.kinematicsMode === 'cantilever_four_bar') {
        const angle =
          v === null
            ? '待测'
            : Math.abs(Number(v) - s.tailgate.lowerPivotOffsetZMm) > s.tailgate.armLengthMm
              ? '超出臂长'
              : armAngle(s.tailgate, Number(v)).toFixed(2) + '°';
        lines.push(
          '# 工作摆角 = ' +
            angle +
            '  # 相对水平，板根高于固定轴为正。按角度输入时删掉尾板升降量行和本行开头的 #',
        );
      }
    }
  }
  if (s.scenarioType !== 'E_direct_floor') lines.push(
    '',
    '【尾板底部加强筋】',
    '# 单位 mm，每根按横向中心偏移、宽度、下凸高度、起点、终点填写。横偏相对尾板中心，起终点从根轴向板尖量。',
    '加强筋 = ' + ribs(s) + '  # 每根用 / 分隔，没有填无',
  );
  return lines.join('\n');
}

function numberIn(raw: string, unit: string, min: number, max: number) {
  const m = raw.replace(/−/g, '-').match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*([a-zA-Z°度毫米厘米米%％]*)$/);
  if (!m) throw Error('请填写数字和单位 ' + unit);
  const u = m[2].toLowerCase() || unit;
  const factor =
    unit === 'mm'
      ? new Map([
          ['mm', 1],
          ['毫米', 1],
          ['厘米', 10],
          ['cm', 10],
          ['m', 1000],
          ['米', 1000],
        ]).get(u)
      : u.replace('度', '°').replace('％', '%') === unit
        ? 1
        : undefined;
  if (!factor) throw Error('单位应为 ' + unit);
  const v = Number(m[1]) * factor;
  if (v < min || v > max) throw Error('范围为 ' + min + ' 至 ' + max + ' ' + unit);
  return v;
}
export function parseSheet(base: DockFitScenario, text: string) {
  if (!text.trim()) return { next: base, errors: [] as string[], changes: [] as string[] };
  let next = cloneScenario(base);
  const errors: string[] = [],
    changes: string[] = [];
  const seen = new Set<string>();
  let swing: number | undefined;
  const rows = text
    .split(/\r?\n/)
    .map((line, i) => ({ line: line.trim(), i: i + 1 }))
    .filter(({ line }) => line && !line.startsWith('#') && !/^【[^】]+】$/.test(line));
  // 先切换桥接方式，再覆盖该模式的板舌角，粘贴顺序不影响结果。
  rows.sort((a, b) => Number(b.line.startsWith('桥接方式')) - Number(a.line.startsWith('桥接方式')));
  for (const { line, i } of rows) {
    const match = line.match(/^([^=：:]+?)[=：:](.*)$/);
    if (!match) {
      errors.push('第 ' + i + ' 行缺少等号');
      continue;
    }
    const label = match[1].trim();
    try {
      if (seen.has(label)) throw Error('参数重复');
      seen.add(label);
      const val = match[2].trim();
      const raw = val.startsWith('"') ? val.replace(/^(.*")\s+#.*$/, '$1') : val.split('#')[0].trim();
      if (!raw) throw Error('请填写数值，或删掉此行');
      if (label === '工作摆角') {
        swing = numberIn(raw, '°', -89, 89);
        continue;
      }
      if (label === '加强筋') {
        const before = ribs(next);
        next.tailgate.ribs =
          raw === '无'
            ? []
            : raw.split('/').map((item, j) => {
                const parts = item.split(/[,，]/);
                if (parts.length !== 5) throw Error('每根需填 5 个数');
                const [yCenterMm, widthMm, heightMm, xStartFromRootMm, xEndFromRootMm] = parts.map((p, k) =>
                  numberIn(p.trim(), 'mm', k === 0 ? -5000 : k === 3 ? 0 : 1, 5000),
                );
                if (xStartFromRootMm >= xEndFromRootMm) throw Error('终点必须大于起点');
                return {
                  id: next.tailgate.ribs[j]?.id ?? 'rib-' + j,
                  yCenterMm,
                  widthMm,
                  heightMm,
                  xStartFromRootMm,
                  xEndFromRootMm,
                };
              });
        if (before !== ribs(next)) changes.push(label + ' ' + before + ' → ' + ribs(next));
        continue;
      }
      const field = fields.find((f) => f[1] === label);
      if (!field) throw Error('未识别的参数名');
      const [path, , , fmt = 'mm', min = 1, max = 50000, nullable] = field;
      const before = read(next, path);
      let v: unknown;
      let tag: DataQuality | undefined;
      if (typeof fmt === 'object') {
        if (!Object.hasOwn(fmt, raw)) throw Error('可选 ' + Object.keys(fmt).join(' / '));
        v = fmt[raw];
      } else if (fmt === '文本') {
        v = raw.startsWith('"') ? JSON.parse(raw) : raw;
      } else {
        const parts = raw.match(/^(.*?)\s*\[(实测|估算|未知)\]$/);
        const value = parts ? parts[1] : raw;
        if (value === '待测' && !nullable) throw Error('此项必须填写数字');
        v = value === '待测' ? null : numberIn(value, fmt, min, max);
        const old = getFieldQuality(next, path);
        tag = parts
          ? (Object.keys(qualityNames) as DataQuality[]).find((k) => qualityNames[k] === parts[2])
          : v === before
            ? old
            : 'estimated';
        if (v === null && before !== null) tag = 'unknown';
        if (v !== before || old !== tag) {
          next.fieldMeta[path] = { quality: tag ?? 'estimated', source: '参数清单' };
          changes.push(
            label +
              ' ' +
              show(before, fmt) +
              ' [' +
              qualityNames[old] +
              '] → ' +
              show(v, fmt) +
              ' [' +
              qualityNames[next.fieldMeta[path].quality] +
              ']',
          );
        }
      }
      if (v === before) continue;
      if (!tag) changes.push(label + ' ' + show(before, fmt) + ' → ' + show(v, fmt));
      if (path === 'scenarioType') next = withBridge(next, v as DockFitScenario['scenarioType']);
      else {
        const { obj, key } = target(next, path);
        obj[key] = v;
        if (path === 'equipment.type') next.equipment.label = raw;
      }
    } catch (e) {
      errors.push(
        '第 ' +
          i +
          ' 行 · ' +
          label +
          ' · ' +
          (e instanceof SyntaxError ? '请检查文本引号' : (e as Error).message),
      );
    }
  }
  if (swing !== undefined) {
    if (seen.has('尾板升降量')) errors.push('工作摆角与尾板升降量只填一项');
    else if (next.tailgate.kinematicsMode !== 'cantilever_four_bar')
      errors.push('工作摆角只适用于悬臂四连杆');
    else {
      const lift = liftFromAngle(next.tailgate, swing);
      if (next.tailgate.liftOffsetMm !== lift) {
        changes.push('尾板升降量 ' + show(next.tailgate.liftOffsetMm) + ' → ' + lift.toFixed(2) + ' mm');
        next.tailgate.liftOffsetMm = lift;
        next.fieldMeta['tailgate.liftOffsetMm'] = { quality: 'estimated' };
      }
    }
  }
  if (
    next.deck.minPitchDeg > next.deck.maxPitchDeg ||
    next.lip.minFlipDeg > next.lip.maxFlipDeg ||
    (next.scenarioType !== 'E_direct_floor' &&
      (next.tailgate.minPitchDeg > next.tailgate.maxPitchDeg ||
        next.tailgate.minLiftOffsetMm > next.tailgate.maxLiftOffsetMm))
  )
    errors.push('下限不能大于上限');
  if (next.scenarioType === 'C_slot') next.strategy = 'deploy_then_reverse';
  const problem = next.scenarioType !== 'E_direct_floor' && invalidCut(next.tailgate);
  if (problem) errors.push(problem);
  return { errors, changes, next: errors.length ? base : next };
}
