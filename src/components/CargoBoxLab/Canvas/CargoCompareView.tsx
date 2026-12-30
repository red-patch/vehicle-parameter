// 多方案同屏联动对比视图：严格使用单个 <Canvas> + @react-three/drei <View> 分区视口（避免多 WebGL 上下文）

import { useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, PerspectiveCamera, View } from '@react-three/drei';
import { Checkbox, Segmented, Slider, Space, Switch } from 'antd';
import { getCargoPalette } from '../../../design-tokens';
import { useThemeStore } from '../../../store/themeStore';
import {
  buildComparisonColumns,
  COMPARISON_ROWS,
  computeChassisPreview,
  evaluateOpeningMetrics,
  resolveBoxGeometry,
  type CargoStyle,
  type CargoScheme,
} from '../../../utils/cargoBox';
import { CargoAlignmentTable } from '../CargoAlignmentTable';
import { CargoSceneContent } from './CargoScene3D';

interface CargoCompareViewProps {
  style: CargoStyle;
  active: boolean;
  schemes: CargoScheme[];
  selectedIds: string[];
  syncOpenRatio: number;
  onSelectedIdsChange: (ids: string[]) => void;
  onSyncOpenRatioChange: (ratio: number) => void;
}

export function CargoCompareView({
  style,
  active,
  schemes,
  selectedIds,
  syncOpenRatio,
  onSelectedIdsChange,
  onSyncOpenRatioChange,
}: CargoCompareViewProps) {
  const isDark = useThemeStore((s) => s.isDarkMode);
  const pal = getCargoPalette(isDark);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [linkCamera, setLinkCamera] = useState(true);
  const [tableMode, setTableMode] = useState<'summary' | 'alignment'>('summary');

  const visibleSchemes = useMemo(() => {
    const picked = schemes.filter((s) => selectedIds.includes(s.id)).slice(0, 3);
    return picked.length > 0 ? picked : schemes.slice(0, 2);
  }, [schemes, selectedIds]);

  const cols = useMemo(
    () => buildComparisonColumns(visibleSchemes, visibleSchemes[0]?.id, syncOpenRatio),
    [visibleSchemes, syncOpenRatio],
  );

  return (
    <div ref={containerRef} className="flex flex-col gap-2 h-full min-h-0 overflow-y-auto">
      <div className="cargo-box-topbar">
        <Space size={10} wrap>
          <span className="text-caption font-medium text-2">对比方案（最多 3 个）：</span>
          {schemes.map((s) => (
            <Checkbox
              key={s.id}
              checked={visibleSchemes.some((v) => v.id === s.id)}
              onChange={(e) => {
                const next = e.target.checked
                  ? [...new Set([...selectedIds, s.id])].slice(0, 3)
                  : selectedIds.filter((id) => id !== s.id);
                onSelectedIdsChange(next);
              }}
            >
              <span className="text-caption">{s.name}</span>
            </Checkbox>
          ))}
        </Space>
        <Space size={12} wrap>
          <label className="flex items-center gap-1.5 text-caption">
            <span className="text-2">同步开度</span>
            <Slider
              className="w-[140px] m-0"
              min={0}
              max={100}
              value={Math.round(syncOpenRatio * 100)}
              onChange={(v) => onSyncOpenRatioChange(v / 100)}
            />
            <span className="w-[34px] tabular-nums">{Math.round(syncOpenRatio * 100)}%</span>
          </label>
          <label className="flex items-center gap-1.5 text-caption">
            <span className="text-2">联动视角</span>
            <Switch size="small" checked={linkCamera} onChange={setLinkCamera} />
          </label>
        </Space>
      </div>

      {/* 单 WebGL <Canvas> + 多 <View> 共享上下文 */}
      <div className="relative rounded-lg border border-line overflow-hidden" style={{ background: pal.canvasBg }}>
        <div
          className="grid gap-1 p-1"
          style={{ gridTemplateColumns: `repeat(${Math.max(1, visibleSchemes.length)}, minmax(0, 1fr))` }}
        >
          {visibleSchemes.map((s) => {
            const boxGeo = resolveBoxGeometry(s.box);
            const ratioOverrides = Object.fromEntries(
              s.doors.flatMap((d) => d.leaves.map((l) => [l.id, syncOpenRatio])),
            );
            const openings = s.doors.map((d) => evaluateOpeningMetrics(d, boxGeo, ratioOverrides));
            const chassisRes = computeChassisPreview(boxGeo, s.chassisPreview);
            return (
              <div key={s.id} className="flex flex-col rounded border border-line/70 overflow-hidden">
                <div className="px-2 py-1 text-caption font-medium bg-surface-2 border-b border-line truncate">
                  {s.name}
                </div>
                <View className="w-full h-[260px]">
                  <PerspectiveCamera makeDefault position={[6.0, 3.4, -5.5]} fov={38} near={0.05} far={80} />
                  <OrbitControls makeDefault target={[boxGeo.inner.length / 2000, boxGeo.inner.height / 2000, -boxGeo.inner.width / 2000]} enableDamping={linkCamera} />
                  <CargoSceneContent
                    style={style}
                    scheme={s}
                    boxGeo={boxGeo}
                    openings={openings}
                    cuboid={null}
                    chassisResult={chassisRes}
                    previewMode={s.chassisPreview.enabled ? 'vehicle' : 'box'}
                    selected={null}
                    slice={{ axis: null, positionMm: 0 }}
                    isDemo={false}
                    onSelect={() => {}}
                    onToggleLeafOpen={() => {}}
                  />
                </View>
              </div>
            );
          })}
        </div>
        {active && (
          <Canvas
            className="!fixed !inset-0 !pointer-events-none"
            eventSource={containerRef as React.RefObject<HTMLElement>}
            frameloop="always"
            dpr={[1, 2]}
          >
            <View.Port />
          </Canvas>
        )}
      </div>

      {/* 差异对比表 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Segmented
            size="small"
            value={tableMode}
            onChange={(v) => setTableMode(v as 'summary' | 'alignment')}
            options={[
              { label: '综合指标对比', value: 'summary' },
              { label: '容积与结构对齐表', value: 'alignment' },
            ]}
          />
        </div>
        {tableMode === 'alignment' ? (
          <CargoAlignmentTable
            schemes={schemes}
            selectedIds={selectedIds}
            onSelectedIdsChange={onSelectedIdsChange}
          />
        ) : (
          <div className="rounded-lg border border-line bg-surface-2 p-2.5 overflow-x-auto">
            <table className="w-full text-caption">
              <thead>
                <tr className="border-b border-line text-3">
                  <th className="text-left py-1.5 pr-2 font-medium">指标</th>
                  <th className="text-left py-1.5 pr-2 font-medium">口径说明</th>
                  {cols.map((c) => (
                    <th key={c.schemeId} className="text-right py-1.5 px-2 font-medium">
                      {c.label}{c.isReference ? '（基准）' : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {COMPARISON_ROWS.map((spec) => (
                  <tr key={spec.key} className="border-b border-line/60">
                    <td className="py-1 pr-2 text-1">{spec.label} ({spec.unit})</td>
                    <td className="py-1 pr-2 text-3">{spec.note}</td>
                    {cols.map((c) => {
                      const val = c[spec.key];
                      return (
                        <td key={c.schemeId} className="py-1 px-2 text-right tabular-nums text-1">
                          {typeof val === 'number' ? val.toFixed(spec.digits ?? 2) : '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
