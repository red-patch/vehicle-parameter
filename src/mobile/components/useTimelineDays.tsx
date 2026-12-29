import { useMemo, useState } from 'react';
import type { UnifiedTimelineEntry } from '../../utils/fieldSurvey';
import { IconChevronDown } from './Icons';

export function useTimelineDays(items: UnifiedTimelineEntry[], arranging: boolean) {
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const { days, entries } = useMemo(() => {
    const days = new Map<string, UnifiedTimelineEntry[]>();
    const normalized = items.map((item) => {
      const key = item.entryType === 'media' && item.media.capturedTimeSource === 'file_mtime'
        ? '' : item.dayKey;
      const entry = key === item.dayKey ? item : { ...item, dayKey: key };
      const group = days.get(key);
      if (group) group.push(entry);
      else days.set(key, [entry]);
      return entry;
    });
    // 排序和批量选择沿用完整原序，保持拖动索引和连选范围一致。
    return { days, entries: arranging ? normalized : [...days.values()].flat() };
  }, [items, arranging]);

  const folded = (key: string) => !arranging && collapsed.has(key);
  const allFolded = [...days.keys()].every(folded);
  const toggle = (keys: Iterable<string>, close: boolean) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      for (const key of keys) {
        if (close) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  };
  const header = (key: string) => {
    const label = key || '时间未知';
    if (arranging) return <h3>{label}</h3>;
    return (
      <button className="smx-day" type="button" aria-expanded={!folded(key)}
        onClick={() => toggle([key], !folded(key))}>
        <IconChevronDown size={16} />
        {label}
        <span>{days.get(key)?.length} 项</span>
      </button>
    );
  };
  const overview = !arranging && days.size > 1 && (
    <div className="smx-days">
      <span>{days.size - Number(days.has(''))} 天{days.has('') && ' · 含时间未知素材'}</span>
      <button type="button" onClick={() => toggle([...days.keys()], !allFolded)}>
        {allFolded ? '全部展开' : '全部收起'}
      </button>
    </div>
  );
  return { entries, header, folded, overview };
}
