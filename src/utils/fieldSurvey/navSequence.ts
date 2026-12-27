import { formatLocalDayKey } from './timelineView';
import type { MediaAssetMeta, SurveyMediaKind } from './types';

/**
 * 大图（标注弹窗）上下滑切换用的导航序列条目。
 *
 * 为什么单独抽一个纯函数：大图弹窗只拿到当前一条 `item`，而「上一条 / 下一条」
 * 必须与时间轴的展示顺序完全一致（含跨天、含废片过滤规则），这段规则既要在
 * 弹窗里算索引，又要在单测里逐条断言，放组件里就只能靠渲染间接验证。
 */
export interface SurveyNavItem {
  id: string;
  /** 本地日期键 `YYYY-MM-DD`；时间不可信（file_mtime）时为 `''` */
  dayKey: string;
  /** 拍摄时刻（Unix ms）；dayKey 为空时仅作原始值保留，不用于展示日期 */
  timestampMs: number;
  kind: SurveyMediaKind;
}

/**
 * 构建导航序列。
 *
 * 规则（与时间轴展示顺序对齐）：
 * 1. 先按 `orderIndex`（用户手动顺序）再按 `capturedAtMs` 排序——与 FieldSurveyView 的
 *    `orderedMedia` 同一口径，调用方即使传未排序的列表也不会得到另一个顺序；
 * 2. 过滤掉 `excluded` 废片，但**当前打开的那一条必须留在序列里**（否则用户标了废片后
 *    指示条会显示 0 / N，也没法从废片滑回正常素材）；
 * 3. `capturedTimeSource === 'file_mtime'` 的条目没有可信拍摄时间：`dayKey` 视为 `''`，
 *    并整体排到序列末尾（与 timelineMatrix 的「时间未知」分段一致，避免补录素材插进
 *    真实拍摄时段里把日期提示打乱）；
 * 4. 视频、语音与照片一视同仁——按钮切换对三种素材都生效（手势只对照片生效，见弹窗）。
 */
export function buildNavSequence(
  orderedMedia: MediaAssetMeta[],
  currentId?: string | null,
  timezoneOffsetMin?: number,
): SurveyNavItem[] {
  const sorted = [...orderedMedia].sort(
    (a, b) => a.orderIndex - b.orderIndex || a.capturedAtMs - b.capturedAtMs,
  );
  const timeKnown: SurveyNavItem[] = [];
  const timeUnknown: SurveyNavItem[] = [];

  for (const media of sorted) {
    if (media.excluded && media.id !== currentId) continue;
    const known = media.capturedTimeSource !== 'file_mtime';
    const entry: SurveyNavItem = {
      id: media.id,
      dayKey: known ? formatLocalDayKey(media.capturedAtMs, timezoneOffsetMin) : '',
      timestampMs: media.capturedAtMs,
      kind: media.kind,
    };
    (known ? timeKnown : timeUnknown).push(entry);
  }

  return [...timeKnown, ...timeUnknown];
}

/** 当前素材在序列里的下标；不在序列里（例如序列未提供）返回 -1 */
export function navIndex(items: SurveyNavItem[], currentId: string): number {
  return items.findIndex((entry) => entry.id === currentId);
}

/** 相邻素材；`dir` 取 -1（上一条）/ 1（下一条），到边界或当前不在序列里返回 null */
export function neighborOf(
  items: SurveyNavItem[],
  currentId: string,
  dir: -1 | 1,
): SurveyNavItem | null {
  const index = navIndex(items, currentId);
  if (index < 0) return null;
  return items[index + dir] ?? null;
}
