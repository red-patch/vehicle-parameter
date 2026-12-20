// ============================================================================
// VPW Phase 2「结构工艺」视图 ①：L4 典型集成安装结构图谱
// 6 大核心场景 · 矢量剖面示意 · 3 条设计铁律 · 材料/工艺/紧固件 · 避坑清单 · 5 条评审提问
// ============================================================================

import React, { useMemo, useState } from 'react';
import { Button, Tag } from 'antd';
import {
  CalculatorOutlined,
  CheckCircleOutlined,
  QuestionCircleOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import FacetChips, { type FacetOption } from '../common/FacetChips';
import { MOUNTING_GUIDE_SCENES } from './data/mountingGuides';
import MountingDiagram from './svg/MountingDiagrams';
import type { MountingGuideScene, MountingSceneCategory, MountingSceneId, PartRole } from './types';

interface MountingAtlasViewProps {
  selectedSceneId: MountingSceneId;
  onSelectScene: (id: MountingSceneId) => void;
  onLaunchRoiWithRole: (role: PartRole, sceneTitle: string) => void;
}

const CATEGORY_LABELS: Record<MountingSceneCategory, string> = {
  sensor: '感知安装',
  power_ecu: '域控 / 高压',
  sealing: '防水密封',
  enclosure: '外罩 / 检修门',
};

const MountingAtlasView: React.FC<MountingAtlasViewProps> = ({
  selectedSceneId,
  onSelectScene,
  onLaunchRoiWithRole,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [hoveredPrincipleIdx, setHoveredPrincipleIdx] = useState<number | null>(null);

  const categoryOptions = useMemo<FacetOption[]>(() => {
    const counts = new Map<MountingSceneCategory, number>();
    for (const s of MOUNTING_GUIDE_SCENES) {
      counts.set(s.category, (counts.get(s.category) ?? 0) + 1);
    }
    return (Object.keys(CATEGORY_LABELS) as MountingSceneCategory[]).map((cat) => ({
      value: cat,
      label: CATEGORY_LABELS[cat],
      count: counts.get(cat) ?? 0,
    }));
  }, []);

  const visibleScenes = useMemo<readonly MountingGuideScene[]>(() => {
    if (!categoryFilter) return MOUNTING_GUIDE_SCENES;
    return MOUNTING_GUIDE_SCENES.filter((s) => s.category === categoryFilter);
  }, [categoryFilter]);

  const activeScene =
    visibleScenes.find((s) => s.id === selectedSceneId) ??
    MOUNTING_GUIDE_SCENES.find((s) => s.id === selectedSceneId) ??
    MOUNTING_GUIDE_SCENES[0];

  return (
    <div className="h-full min-h-0 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <FacetChips
          options={categoryOptions}
          value={categoryFilter}
          onChange={setCategoryFilter}
          clearable
        />
        <span className="text-caption text-3">
          覆盖 L4 无人车车顶雷达、77GHz 透波、IP67 透气阀/O 型圈、CTE 热膨胀与快拆舱门 6 大高频结构场景
        </span>
      </div>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* 左侧场景目录 */}
        <div className="lg:col-span-4 min-h-0 overflow-y-auto space-y-2 pr-0.5">
          {visibleScenes.map((scene) => {
            const active = scene.id === activeScene.id;
            return (
              <button
                key={scene.id}
                type="button"
                onClick={() => {
                  setHoveredPrincipleIdx(null);
                  onSelectScene(scene.id);
                }}
                className={`vp-pressable w-full text-left rounded-lg border px-3.5 py-3 transition-colors ${
                  active
                    ? 'border-[var(--brand-border)] bg-brand-weak'
                    : 'border-default surface-container hover:bg-surface-hover'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className={`text-body font-medium ${active ? 'text-brand' : 'text-1'}`}>
                    {scene.title}
                  </span>
                  {scene.ipRating && (
                    <Tag className="m-0 shrink-0" color={active ? 'blue' : undefined}>
                      {scene.ipRating}
                    </Tag>
                  )}
                </div>
                <div className="text-caption text-3 line-clamp-2">{scene.subtitle}</div>
              </button>
            );
          })}
        </div>

        {/* 右侧结构详情与示意 */}
        <div className="lg:col-span-8 min-h-0 overflow-y-auto rounded-lg border border-default surface-container p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-title font-semibold text-1 m-0">{activeScene.title}</h2>
                <Tag color="blue" className="m-0">
                  {CATEGORY_LABELS[activeScene.category]}
                </Tag>
                {activeScene.ipRating && (
                  <Tag color="green" className="m-0">
                    {activeScene.ipRating}
                  </Tag>
                )}
              </div>
              <div className="text-aux text-3 mt-1">{activeScene.subtitle}</div>
            </div>
            <Button
              type="primary"
              size="small"
              icon={<CalculatorOutlined />}
              onClick={() => onLaunchRoiWithRole(activeScene.defaultPartRole, activeScene.title)}
            >
              用此场景测算开模 ROI
            </Button>
          </div>

          {/* 矢量结构剖面示意 */}
          <div className="rounded-lg border border-default surface-inset p-2.5">
            <MountingDiagram
              sceneId={activeScene.id}
              activeFocus={hoveredPrincipleIdx}
              onHoverFocus={setHoveredPrincipleIdx}
            />
          </div>

          {/* 3 条核心设计铁律（全 6 场景与工程图纸双向悬停高亮联动） */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-aux font-semibold text-1">
                <CheckCircleOutlined className="text-brand" />
                <span>核心结构设计原则</span>
              </div>
              <span className="text-caption text-3">悬停条目可联动高亮图纸对应剖面结构</span>
            </div>
            <div className="space-y-1.5">
              {activeScene.principles.map((p, idx) => {
                const isFocused = hoveredPrincipleIdx === idx;
                return (
                  <div
                    key={idx}
                    onMouseEnter={() => setHoveredPrincipleIdx(idx)}
                    onMouseLeave={() => setHoveredPrincipleIdx(null)}
                    className={`rounded-md border px-3 py-2 text-aux flex items-start gap-2 cursor-pointer transition-colors ${
                      isFocused
                        ? 'border-[var(--brand-border)] bg-brand-weak text-1'
                        : 'border-default surface-inset text-2'
                    }`}
                  >
                    <span className="font-mono font-semibold text-brand shrink-0">0{idx + 1}</span>
                    <span>{p}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 推荐材质 / 工艺 / 紧固件 */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <div className="rounded-lg border border-default surface-inset p-3">
              <div className="text-caption font-semibold text-2 mb-2">推荐材料</div>
              <ul className="m-0 pl-4 space-y-1 text-caption text-2">
                {activeScene.recommendedMaterials.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-lg border border-default surface-inset p-3">
              <div className="text-caption font-semibold text-2 mb-2">典型制造工艺</div>
              <ul className="m-0 pl-4 space-y-1 text-caption text-2">
                {activeScene.recommendedProcesses.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-lg border border-default surface-inset p-3">
              <div className="text-caption font-semibold text-2 mb-2">典型标准件 / 密封件</div>
              <ul className="m-0 pl-4 space-y-1 text-caption text-2">
                {activeScene.typicalFasteners.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* 常见踩坑红线 */}
          <div className="rounded-lg border border-default surface-inset p-3 space-y-1.5">
            <div className="flex items-center gap-1.5 text-aux font-semibold text-warning-text">
              <WarningOutlined />
              <span>工程踩坑警示</span>
            </div>
            <ul className="m-0 pl-4 space-y-1 text-caption text-2">
              {activeScene.pitfalls.map((pit) => (
                <li key={pit}>{pit}</li>
              ))}
            </ul>
          </div>

          {/* 5 条评审提问清单 */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-aux font-semibold text-1">
              <QuestionCircleOutlined className="text-brand" />
              <span>面向结构工程师 / 供应商的 5 条评审必问清单</span>
            </div>
            <ol className="m-0 pl-5 space-y-1.5 text-aux text-2">
              {activeScene.reviewQuestions.map((q, idx) => (
                <li key={idx}>{q}</li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
};

export default MountingAtlasView;
