import { describe, expect, it } from 'vitest';
import { buildVideoFileName } from '../../../components/DockFitLab/videoRecorder';
import { evaluateDockFit } from '../evaluator';
import { buildSceneProxies } from '../geometryProxy';
import { createPassingDemoDPreset, DOCK_FIT_PASSING_PRESETS } from '../presets';

describe('DockFitLab passing demo presets', () => {
  it.each(DOCK_FIT_PASSING_PRESETS.map((p) => [p.id, p] as const))(
    '%s passes final docking with zero dynamic interference and full measured quality',
    (_id, preset) => {
      const ev = evaluateDockFit(preset);
      expect(ev.finalDocking.status).toBe('pass');
      expect(ev.fullProcess.allInterferences.length).toBe(0);
      expect(ev.overallVerdict).not.toBe('fail');
      expect(ev.estimatedFieldsCount).toBe(0);
      expect(ev.unknownFieldsCount).toBe(0);
    },
  );

  it('plain concrete dock mode omits deck, lip, pit, and deck_prepare phases', () => {
    const s = createPassingDemoDPreset();
    const ev = evaluateDockFit(s);
    const proxies = buildSceneProxies(s, ev.finalDocking.pose);
    expect(proxies.some((p) => p.id === 'dock_plain_slab')).toBe(true);
    expect(proxies.some((p) => p.category === 'deck' || p.category === 'lip')).toBe(false);
    expect(
      ev.fullProcess.timeline.segments.some(
        (seg) => seg.id === 'deck_prepare' || seg.id === 'deploy_lip',
      ),
    ).toBe(false);
  });

  it('builds safe video export filenames with expected extension', () => {
    const fixedDate = new Date(2026, 11, 25, 23, 20, 5);
    expect(buildVideoFileName('标准演示 A · 板舌搭尾板（可通行）', '3d', 'mp4', fixedDate)).toBe(
      '标准演示_A_板舌搭尾板（可通行）_3D_20261225-232005.mp4',
    );
    expect(buildVideoFileName('a/b:c*d', 'side', 'webm', fixedDate)).toBe(
      'a_b_c_d_侧视_20261225-232005.webm',
    );
  });
});
