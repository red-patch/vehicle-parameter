import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_CATALOG } from '../catalog';
import { scenarioMatchesFilterV5, sortScenariosV5 } from '../filter';
import { createInitialDataset, INITIAL_LEGACY_LIBRARY } from '../initialData';
import {
  canDeleteSegment,
  cloneScenarioVariant,
  computeDatasetDiff,
  deleteSegmentWithPolicy,
  migrateDatasetToV5,
  syncLegacyProjections,
} from '../migration';
import { buildOfflineShowcaseHtml } from '../offlineExport';
import {
  createInitialStoreState,
  loadUrbanDeliveryStoreFromLocal,
  saveUrbanDeliveryStoreToLocal,
  URBAN_DELIVERY_STORAGE_KEY,
} from '../storage';
import { drawCarV5Svg, renderRouteSvg, resolveVehicleSpec } from '../svgRender';
import { formatTimeBlockRange, splitTimeBlock } from '../time';
import type { UrbanDeliveryScenario } from '../types';
import { checkV5, effectiveRouteStatus, validateFleetGroupsV5 } from '../validation';

function ensureLocalStorage(): void {
  if (typeof (globalThis.localStorage as Storage | undefined)?.clear === 'function') return;
  const map = new Map<string, string>();
  const fake: Storage = {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => {
      map.delete(k);
    },
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: fake });
  Object.defineProperty(window, 'localStorage', { configurable: true, writable: true, value: fake });
}

describe('urbanDelivery 核心迁移与校验', () => {
  afterEach(() => {
    ensureLocalStorage();
    window.localStorage.clear();
  });

  it('内置 6 个原场景迁移后完整且通过 checkV5', () => {
    const ds = createInitialDataset();
    expect(ds.format).toBe(5);
    expect(ds.rows).toHaveLength(6);
    expect(ds.rows.map((r) => r.name)).toEqual([
      '快递分拨驳运',
      '商超区域统配',
      '便利店夜配',
      '前置仓极速补货',
      '快消城配 B2B',
      '餐饮生鲜 B2B',
    ]);
    expect(() => checkV5(ds)).not.toThrow();

    const darkstore = ds.rows.find((r) => r.id === 'darkstore')!;
    expect(darkstore.gap).toContain('卸货责任待核实');
    expect(effectiveRouteStatus(darkstore, { status: '直接可切' })).toBe('需核实卸货责任');

    expect(DEFAULT_CATALOG.nodes).toHaveLength(11);
    expect(DEFAULT_CATALOG.vehicles).toHaveLength(15);
    expect(DEFAULT_CATALOG.parts).toHaveLength(11);
    expect(DEFAULT_CATALOG.packages).toHaveLength(6);
    expect(DEFAULT_CATALOG.handlingTools).toHaveLength(5);
  });

  it('跨午夜时间块 23:00–06:30 自动拆分为 day1 + day2 并标注次日', () => {
    const block = { start: '23:00', end: '06:30', overnight: false };
    expect(splitTimeBlock(block)).toEqual([
      { fromMin: 1380, toMin: 1440, part: 'day1' },
      { fromMin: 0, toMin: 390, part: 'day2' },
    ]);
    expect(formatTimeBlockRange(block)).toBe('23:00–次日 06:30');
  });

  it('用车组占比按口径独立统计，超 100% 报错、未满 100% 警告、缺失不补零', () => {
    const validMixedBasis = validateFleetGroupsV5([
      { id: 'g1', segmentId: '', purpose: '', role: '', basis: '趟次', pct: 60, vehicles: [], rawNote: '' },
      { id: 'g2', segmentId: '', purpose: '', role: '', basis: '台数', pct: 80, vehicles: [], rawNote: '' },
      { id: 'g3', segmentId: '', purpose: '', role: '', basis: '趟次', pct: null, vehicles: [], rawNote: '' },
    ]);
    expect(validMixedBasis.ok).toBe(true);
    expect(validMixedBasis.errors).toEqual([]);
    expect(validMixedBasis.warnings).toEqual([]);

    const overflow = validateFleetGroupsV5([
      { id: 'g1', segmentId: '', purpose: '', role: '', basis: '趟次', pct: 70, vehicles: [], rawNote: '' },
      { id: 'g2', segmentId: '', purpose: '', role: '', basis: '趟次', pct: 40, vehicles: [], rawNote: '' },
    ]);
    expect(overflow.ok).toBe(false);
    expect(overflow.errors[0]).toContain('已超过 100%');

    const underflow = validateFleetGroupsV5([
      { id: 'g1', segmentId: '', purpose: '', role: '', basis: '趟次', pct: 40, vehicles: [], rawNote: '' },
      { id: 'g2', segmentId: '', purpose: '', role: '', basis: '趟次', pct: 30, vehicles: [], rawNote: '' },
    ]);
    expect(underflow.ok).toBe(true);
    expect(underflow.warnings[0]).toContain('未满 100%');
  });

  it('路段删除引用保护：阻止直接删、支持解绑与级联删除', () => {
    const ds = createInitialDataset();
    const s: UrbanDeliveryScenario = structuredClone(ds.rows[0]);
    const segId = s.segments[0].id;
    s.fleetGroupsV5[0].segmentId = segId;

    expect(canDeleteSegment(s, segId).canDelete).toBe(false);
    const blocked = deleteSegmentWithPolicy(s, segId);
    expect(blocked.ok).toBe(false);
    expect(s.segments.some((x) => x.id === segId)).toBe(true);

    const unlinkCopy = structuredClone(s);
    const unlinked = deleteSegmentWithPolicy(unlinkCopy, segId, 'unlink');
    expect(unlinked.ok).toBe(true);
    expect(unlinkCopy.segments.some((x) => x.id === segId)).toBe(false);
    expect(unlinkCopy.fleetGroupsV5[0].segmentId).toBe('');

    const cascadeCopy = structuredClone(s);
    const beforeCount = cascadeCopy.fleetGroupsV5.length;
    const cascaded = deleteSegmentWithPolicy(cascadeCopy, segId, 'cascade');
    expect(cascaded.ok).toBe(true);
    expect(cascadeCopy.fleetGroupsV5.length).toBe(beforeCount - 1);
  });

  it('复制变体生成全新独立 ID 并重映射 segmentId', () => {
    const ds = createInitialDataset();
    const origin = ds.rows[0];
    origin.fleetGroupsV5[0].segmentId = origin.segments[0].id;

    const variant = cloneScenarioVariant(origin, ds.rows.map((r) => r.name), ds.catalog);
    expect(variant.id).not.toBe(origin.id);
    expect(variant.name).toBe(`${origin.name} 变体`);
    expect(variant.segments[0].id).not.toBe(origin.segments[0].id);
    expect(variant.fleetGroupsV5[0].id).not.toBe(origin.fleetGroupsV5[0].id);
    expect(variant.fleetGroupsV5[0].segmentId).toBe(variant.segments[0].id);
    expect(variant.fleetGroupsV5[0].vehicles[0].id).not.toBe(origin.fleetGroupsV5[0].vehicles[0].id);
  });

  it('修改兼容备注 mix 不覆写结构化 fleetGroupsV5', () => {
    const ds = createInitialDataset();
    const s = structuredClone(ds.rows[0]);
    const before = JSON.stringify(s.fleetGroupsV5);
    s.mix = '完全不同的备注描述 100%';
    syncLegacyProjections(s, ds.catalog);
    expect(JSON.stringify(s.fleetGroupsV5)).toBe(before);
  });

  it('支持原版 Legacy 2.0 / V4 / V5 数据迁移及变更 diff', () => {
    const fromLegacy = migrateDatasetToV5(INITIAL_LEGACY_LIBRARY);
    expect(fromLegacy.format).toBe(5);
    expect(fromLegacy.rows).toHaveLength(6);

    const modified = structuredClone(fromLegacy);
    modified.rows[0].daily = 210;
    const diffs = computeDatasetDiff(fromLegacy, modified);
    expect(diffs.some((d) => d.scope === '快递分拨驳运' && d.label === '日均里程' && d.after === '210')).toBe(true);
  });

  it('多维筛选与排序：支持米数归一、车型模板、部件筛选', () => {
    const ds = createInitialDataset();
    const byMeter = ds.rows.filter((s) => scenarioMatchesFilterV5(s, { query: '4米2' }, ds.catalog));
    expect(byMeter.length).toBeGreaterThanOrEqual(4);

    const byReefer = ds.rows.filter((s) =>
      scenarioMatchesFilterV5(s, { partId: 'part_reefer' }, ds.catalog),
    );
    expect(byReefer.some((s) => s.id === 'cvs')).toBe(true);

    const sorted = sortScenariosV5(ds.rows, 'daily');
    expect(sorted[0].daily).toBeGreaterThanOrEqual(sorted[sorted.length - 1].daily ?? 0);
  });

  it('SVG 渲染与离线 HTML 导出内嵌全部场景及标准库快照且无残余 var(--', () => {
    const ds = createInitialDataset();
    const spec = resolveVehicleSpec(ds.rows[0].fleetGroupsV5[0].vehicles[0], ds.catalog);
    const carSvg = drawCarV5Svg(spec, ds.catalog);
    expect(carSvg).toContain('<svg');
    expect(carSvg).toContain('var(--brand)');

    const routeSvg = renderRouteSvg(ds.rows[0], ds.catalog, false);
    expect(routeSvg).toContain('<svg');

    const mockTokens: Record<string, string> = {
      '--surface-1': 'white',
      '--surface-2': 'white',
      '--surface-3': 'lightgray',
      '--text-1': 'black',
      '--text-2': 'gray',
      '--text-3': 'gray',
      '--brand': 'navy',
      '--brand-weak': 'lavender',
      '--brand-border': 'blue',
      '--info': 'teal',
      '--info-weak': 'azure',
      '--info-text': 'teal',
      '--success': 'green',
      '--success-weak': 'honeydew',
      '--success-text': 'darkgreen',
      '--warning': 'orange',
      '--warning-weak': 'ivory',
      '--warning-text': 'brown',
      '--danger': 'crimson',
      '--danger-weak': 'mistyrose',
      '--danger-text': 'darkred',
      '--border-default': 'gainsboro',
      '--border-strong': 'silver',
    };
    const html = buildOfflineShowcaseHtml(ds, 3, (prop) => mockTokens[prop] ?? '');
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('window.VPW_URBAN_DELIVERY_REPORT');
    for (const s of ds.rows) {
      expect(html).toContain(s.name);
    }
    expect(html).toContain('"packages"');
    // Check inline SVG markup inside HTML has no raw var(-- left
    const svgParts = [...html.matchAll(/<svg[\s\S]*?<\/svg>/g)].map((m) => m[0]);
    expect(svgParts.length).toBeGreaterThan(0);
    for (const svg of svgParts) {
      expect(svg).not.toContain('var(--');
    }
  });

  it('本地存储键与源项目彻底隔离，损坏 JSON 自动回退到内置 6 场景', () => {
    ensureLocalStorage();
    expect(URBAN_DELIVERY_STORAGE_KEY).toBe('vpw.urbanDelivery.v1');
    expect(URBAN_DELIVERY_STORAGE_KEY).not.toBe('city-research-v5-0');

    const initial = createInitialStoreState();
    initial.draft.rows[0].name = '自定义分拨场景';
    expect(saveUrbanDeliveryStoreToLocal(initial)).toBe(true);
    expect(window.localStorage.getItem('city-research-v5-0')).toBeNull();

    const loaded = loadUrbanDeliveryStoreFromLocal();
    expect(loaded.draft.rows[0].name).toBe('自定义分拨场景');

    window.localStorage.setItem(URBAN_DELIVERY_STORAGE_KEY, '{broken json');
    const fallback = loadUrbanDeliveryStoreFromLocal();
    expect(fallback.draft.rows).toHaveLength(6);
  });
});
