/**
 * V1.5 月台适配停车与降板时机反算 Web Worker
 * 将分段缓存动态干涉扫描移出主线程，支持实时进度回报与取消。
 */
import {
  runTimingSearch,
  type TimingSearchConfig,
  type TimingSearchProgress,
  type TimingSearchResult,
} from '../utils/dockFit/timingSolver';
import type { DockFitScenario } from '../utils/dockFit/types';

export type DockFitSearchWorkerRequest =
  | { type: 'start'; requestId: number; scenario: DockFitScenario; config: TimingSearchConfig }
  | { type: 'cancel'; requestId: number };

export type DockFitSearchWorkerResponse =
  | { type: 'progress'; requestId: number; progress: TimingSearchProgress }
  | { type: 'done'; requestId: number; result: TimingSearchResult }
  | { type: 'error'; requestId: number; error: string };

let activeRequestId = 0;
const cancelledIds = new Set<number>();

self.onmessage = (e: MessageEvent<DockFitSearchWorkerRequest>) => {
  const req = e.data;
  if (req.type === 'cancel') {
    cancelledIds.add(req.requestId);
    return;
  }

  activeRequestId = req.requestId;
  cancelledIds.delete(req.requestId);

  try {
    const result = runTimingSearch(req.scenario, req.config, {
      shouldCancel: () => cancelledIds.has(req.requestId) || activeRequestId !== req.requestId,
      onProgress: (progress) => {
        self.postMessage({ type: 'progress', requestId: req.requestId, progress } satisfies DockFitSearchWorkerResponse);
      },
    });
    self.postMessage({ type: 'done', requestId: req.requestId, result } satisfies DockFitSearchWorkerResponse);
  } catch (err) {
    self.postMessage({
      type: 'error',
      requestId: req.requestId,
      error: err instanceof Error ? err.message : String(err),
    } satisfies DockFitSearchWorkerResponse);
  } finally {
    cancelledIds.delete(req.requestId);
  }
};
