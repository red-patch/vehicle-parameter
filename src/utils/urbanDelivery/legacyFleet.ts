import type { ParsedFleetCar, ParsedFleetGroup } from './types';

export const SAMPLE_FLEET_TEXT =
  '社区店主要使用4米2尾板厢货，占趟次六成。大卖场整托用7米6双温冷藏尾板车，占趟次四成。';

const CN_DIGITS = '零一二三四五六七八九十';

export function normalizeFleet(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/(\d+)\s*米\s*(\d)(?!\d)/g, '$1.$2m')
    .replace(/(\d+(?:\.\d+)?)\s*(?:米|M)/g, '$1m')
    .replace(/([零一二两三四五六七八九十\d])成/g, (_, n: string) => {
      const digit = Number.isNaN(Number(n)) ? CN_DIGITS.indexOf(n.replace('两', '二')) : Number(n);
      return `${digit * 10}%`;
    });
}

export function describeCar(name: string, shared = ''): ParsedFleetCar {
  const length = name.match(/(\d+(?:\.\d+)?)\s*m/i)?.[1];
  const spec = (name + shared).replace(/(?:不带|没有|无|不含|不配|无需)(?:尾板|冷机|侧门|冷藏|隔板)/g, '');
  const van = /van|依维柯|[微中大]面/i.test(spec);
  const bed = spec.includes('栏板') ? '栏板' : spec.includes('平板') ? '平板' : '';
  const body = van
    ? '厢式车'
    : bed ||
      (/无人车/.test(spec)
        ? '无人车'
        : /厢|高容|重载|尾板|冷藏|冷冻|双温|轻卡|小卡|中卡|货车/.test(spec) || length
          ? '货车'
          : '');
  const partKeys = ['高容', '低顶', '高顶', '重载', '双温', '冷机', '隔板', '冷藏', '冷冻', '尾板', '侧门', '纯电', '燃油', '混动'];
  const parts = partKeys.filter((k) => spec.includes(k) || (k === '侧门' && spec.includes('侧双门')));
  const label = (shared === '冷藏' ? `${shared}${name}` : `${name}${shared ? ` ${shared}` : ''}`)
    .replace(/(\d)m\s*/g, '$1 m ')
    .trim();
  const lengthType = !length
    ? ''
    : /整车长|车长/.test(spec)
      ? '整车长'
      : /厢内长|厢长/.test(spec)
        ? '货厢长'
        : '标称规格';
  const kindMatch = spec.match(/[微中大]面|小卡|中卡|轻卡/)?.[0];
  return {
    label,
    lengthM: length ? Number(length) : null,
    lengthType,
    body,
    parts,
    id: [body, lengthType, length || '', ...parts, kindMatch || ''].filter(Boolean).join('-'),
  };
}

export function parseFleet(text: string): ParsedFleetGroup[] {
  const clean = normalizeFleet(text || '')
    .replace(/(\d)m\s*,\s*(?=\d+(?:\.\d+)?m[^,;。]*?(?:合计|共占))/g, '$1m/')
    .replace(/(\d)\s+m/g, '$1m')
    .replace(/(\d)m\s*的车/g, '$1m')
    .replace(/(\d)\s*[、/和及]\s*(?=\d+(?:\.\d+)?m)/g, '$1m/');

  return clean
    .split(/[;。\n]+|(?<=%)\s*[,、]|,(?=[^,;。\n%]*\d+(?:\.\d+)?m)/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((raw) => {
      const rates = [...raw.matchAll(/(\d+(?:\.\d+)?)\s*%/g)];
      const basis = raw.match(/趟次|车次|台数|车辆数|货量|订单|运量/)?.[0] || '';
      const rest = raw
        .replace(/(?:合计|共计|共)?\s*占?\s*(?:比|趟次|车次|台数|车辆数|货量|订单|运量)?\s*\d+(?:\.\d+)?\s*%/g, '')
        .replace(/[,\s合计共占比]+$/, '')
        .trim();
      const start = rest.search(
        /整车长|货厢内长|货厢长|车长|\d+(?:\.\d+)?\s*m|[低高]顶|轻型|纯电|双温|冷藏|冷冻|重载|[大中微]面|无人车|厢货|小卡|尾板|van/i,
      );
      const fragments = rest.slice(Math.max(start, 0)).split(/(?:用于|负责|配送至|跑|服务|适用|[,|·])/);
      const title = (fragments.shift() ?? '').trim();
      const condition = [
        rest
          .slice(0, Math.max(start, 0))
          .replace(/(?:主要|一般|优先)?(?:使用|采用|选用|换用|用|切换至|切|配|,)\s*$/, ''),
        ...fragments,
      ]
        .filter(Boolean)
        .join(' ')
        .trim();
      const names = title
        .split(/[/、和及或]/)
        .map((n) => n.trim())
        .filter(Boolean);
      const suffix = names.at(-1)?.match(/^\d+(?:\.\d+)?m\s*(.+)$/)?.[1] || '';
      const cars = names.map((n, i) =>
        describeCar(
          n,
          /^\d+(?:\.\d+)?m$/.test(n)
            ? suffix
            : i > 0 && /^冷藏[中大微]面/.test(names[0]) && /^[大微中]面$/.test(n)
              ? '冷藏'
              : '',
        ),
      );
      const role = raw.match(/备选|备用|拟引入|计划引入|主力|在用|急补|加补/)?.[0] || '';
      return {
        raw,
        condition,
        role,
        basis,
        pct: rates.length === 1 ? Number(rates[0][1]) : null,
        cars,
        ambiguous: rates.length > 1,
      };
    });
}

export function fleetIssue(rows: ParsedFleetGroup[]): string {
  if (rows.some((r) => /[-−]\s*\d+(?:\.\d+)?%/.test(r.raw))) return '请填写非负的单个占比';
  if (rows.some((r) => r.ambiguous)) return '请将不同占比的车型分行填写';
  if (rows.some((r) => r.pct !== null && r.pct > 100)) return '单项占比不能超过 100%';
  const known = rows.filter((r): r is ParsedFleetGroup & { pct: number } => r.pct !== null);
  if (new Set(known.map((r) => r.basis)).size > 1) return '';
  const total = known.reduce((n, r) => n + r.pct, 0);
  if (total > 100.001 || (known.length > 1 && known.length === rows.length && total < 99.999)) {
    return `占比合计为 ${Number(total.toFixed(2))}%，请核对或补充未统计的车型`;
  }
  return '';
}
