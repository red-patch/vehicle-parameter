import { Suspense, useMemo, useState } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import {
  Billboard,
  ContactShadows,
  Edges,
  Environment,
  Grid,
  Html,
  Lightformer,
  Line,
  OrbitControls,
  PerspectiveCamera,
  Text,
} from '@react-three/drei';
import { Button, Checkbox, Popover } from 'antd';
import { TagOutlined } from '@ant-design/icons';
import { configureTextBuilder } from 'troika-three-text';
import { useThemeStore } from '../../store/themeStore';
import { deriveAllMetrics } from './deriveParams';
import type { CanvasOverlays, SavedConfig, VehicleParams } from './types';

// 本地拉丁字体：离线/弱网不挂起 3D 场景
configureTextBuilder({ defaultFontURL: '/fonts/Roboto-Regular.woff' });

const mm2m = (mm: number): number => mm / 1000;

type AnnotationSettings = Record<string, boolean>;

interface DisplayConfig {
  id: number | string;
  name: string;
  params: VehicleParams;
}

const ANNOTATION_CONFIG = [
  { key: 'length', label: '整车总长' },
  { key: 'width', label: '整车总宽' },
  { key: 'height', label: '整车总高' },
  { key: 'cargoVolume', label: '内空容积' },
  { key: 'wheelbase', label: '轴距' },
  { key: 'frame', label: '底盘长度' },
  { key: 'overhangFront', label: '前悬' },
  { key: 'overhangRear', label: '后悬' },
  { key: 'cargoLength', label: '货厢长度' },
  { key: 'deck', label: '货台高度' },
  { key: 'sensor', label: '智驾长度' },
  { key: 'trackWidth', label: '轮距' },
];

const DEFAULT_ANNOTATIONS: AnnotationSettings = {
  length: true,
  width: true,
  height: true,
  cargoVolume: true,
  wheelbase: false,
  frame: false,
  overhangFront: false,
  overhangRear: false,
  cargoLength: false,
  deck: false,
  sensor: false,
  trackWidth: false,
};

const AnnotationControlPanel = ({
  settings,
  onChange,
}: {
  settings: AnnotationSettings;
  onChange: (settings: AnnotationSettings) => void;
}) => {
  const [open, setOpen] = useState(false);
  const activeCount = Object.values(settings).filter(Boolean).length;

  const toggleAll = (value: boolean) => {
    const next: AnnotationSettings = {};
    ANNOTATION_CONFIG.forEach(item => {
      next[item.key] = value;
    });
    onChange(next);
  };

  const content = (
    <div className="w-[180px] flex flex-col gap-1.5">
      <div className="flex items-center justify-between pb-1.5 border-b border-default">
        <span className="text-2 font-medium" style={{ fontSize: 'var(--fs-aux)' }}>
          3D 尺寸标注项
        </span>
        <div className="flex gap-1">
          <Button size="small" type="link" onClick={() => toggleAll(true)} style={{ padding: '0 4px' }}>
            全选
          </Button>
          <Button size="small" type="link" onClick={() => toggleAll(false)} style={{ padding: '0 4px' }}>
            清空
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-1 max-h-[260px] overflow-y-auto">
        {ANNOTATION_CONFIG.map(item => (
          <Checkbox
            key={item.key}
            checked={Boolean(settings[item.key])}
            onChange={() => onChange({ ...settings, [item.key]: !settings[item.key] })}
          >
            <span style={{ fontSize: 'var(--fs-aux)' }}>{item.label}</span>
          </Checkbox>
        ))}
      </div>
    </div>
  );

  return (
    <div style={{ position: 'absolute', top: 12, right: 12, zIndex: 'var(--z-sticky)' }}>
      <Popover
        content={content}
        trigger="click"
        placement="bottomRight"
        open={open}
        onOpenChange={setOpen}
      >
        <Button size="small" icon={<TagOutlined />}>
          标注 ({activeCount}/{ANNOTATION_CONFIG.length})
        </Button>
      </Popover>
    </div>
  );
};

/** 真实轮径 + 真实胎宽 + 轮毂盖细节（修复旧版写死 0.36m Bug） */
const Wheel = ({
  position,
  radius,
  width,
  isGhost,
}: {
  position: [number, number, number];
  radius: number;
  width: number;
  isGhost: boolean;
}) => (
  <group position={position}>
    <mesh rotation={[Math.PI / 2, 0, 0]} castShadow={!isGhost}>
      <cylinderGeometry args={[radius, radius, width, 32]} />
      <meshPhysicalMaterial
        color={isGhost ? '#94a3b8' : '#181c24'}
        roughness={0.78}
        metalness={0.18}
        transparent={isGhost}
        opacity={isGhost ? 0.25 : 1}
        wireframe={isGhost}
      />
    </mesh>
    {!isGhost && (
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[radius * 0.54, radius * 0.54, width + 0.014, 18]} />
        <meshPhysicalMaterial color="#8a93a5" roughness={0.28} metalness={0.82} />
      </mesh>
    )}
  </group>
);

const DimensionLine3D = ({
  start,
  end,
  label,
  offset = [0, 0, 0],
  color = '#64748b',
  outlineColor = '#ffffff',
}: {
  start: [number, number, number];
  end: [number, number, number];
  label: string;
  offset?: [number, number, number];
  color?: string;
  outlineColor?: string;
}) => {
  const s = new THREE.Vector3(...start);
  const e = new THREE.Vector3(...end);
  const off = new THREE.Vector3(...offset);
  const sOff = s.clone().add(off);
  const eOff = e.clone().add(off);
  const center = sOff.clone().lerp(eOff, 0.5);

  return (
    <group>
      <Line points={[sOff, eOff]} color={color} lineWidth={1.2} />
      <Line points={[s, sOff]} color={color} lineWidth={0.6} dashed dashScale={2} opacity={0.5} transparent />
      <Line points={[e, eOff]} color={color} lineWidth={0.6} dashed dashScale={2} opacity={0.5} transparent />
      <Billboard position={center} follow>
        <Text
          fontSize={0.22}
          color={color}
          anchorX="center"
          anchorY="bottom"
          outlineWidth={0.022}
          outlineColor={outlineColor}
        >
          {label}
        </Text>
      </Billboard>
    </group>
  );
};

const VehicleModel = ({
  params,
  isGhost,
  isDark,
  overlays,
  annotationSettings = {},
}: {
  params: VehicleParams;
  isGhost: boolean;
  isDark: boolean;
  overlays: CanvasOverlays;
  annotationSettings?: AnnotationSettings;
}) => {
  const derived = useMemo(() => deriveAllMetrics(params), [params]);

  const {
    overallLength,
    overallWidth,
    overallHeight,
    wheelbase,
    trackWidth,
    wheelRadius,
    chassisOverhangFront,
    chassisOverhangRear,
    platformHeight,
    cargoLength,
    cargoWidth,
    cargoHeight,
    frontModuleLength,
    sensorTopHeight,
    chassisGroundClearance,
    chassisWidth,
    actualOverallLength,
    cargoGap,
    chassisLength,
    innerCargoVolume,
  } = params;

  const L = mm2m(overallLength);
  const CL = mm2m(chassisLength || overallLength);
  const W = mm2m(overallWidth);
  const CW = mm2m(chassisWidth || overallWidth);
  const H = mm2m(overallHeight);
  const wb = mm2m(wheelbase);
  const tw = mm2m(trackWidth);
  const wr = mm2m(wheelRadius);
  const tireW = mm2m(derived.tireWidth);
  const ohF = mm2m(chassisOverhangFront);
  const pH = mm2m(platformHeight);
  const cL = mm2m(cargoLength);
  const cW = mm2m(cargoWidth);
  const cH = mm2m(cargoHeight);
  const fmL = mm2m(frontModuleLength);
  const fmH = Math.max(0.2, mm2m(sensorTopHeight - platformHeight));
  const gc = mm2m(chassisGroundClearance || 200);
  const gap = mm2m(cargoGap || 0);
  const packThickM = mm2m(derived.batteryPackThicknessMm);

  const chassisThickness = Math.max(0.08, pH - gc);
  const chassisY = gc + chassisThickness / 2;
  const cargoY = pH + cH / 2;
  const frontModuleY = pH + fmH / 2;

  const chassisCenterX = L / 2 - CL / 2;
  const frontModuleX = L / 2 - fmL / 2;
  const cargoX = L / 2 - fmL - gap - cL / 2;
  const frontWheelX = L / 2 - ohF;
  const rearWheelX = frontWheelX - wb;
  const lidarX = L / 2 - mm2m(params.lidarSetbackMm);
  const lidarY = mm2m(params.sensorTopHeight);

  const groundZ = W / 2 + 0.9;
  const labelOutline = isDark ? '#0e131b' : '#ffffff';
  const dimMuted = isDark ? '#94a3b8' : '#475569';
  const dimBrand = isDark ? '#8da1f7' : '#2f44d8';

  const cargoColor =
    params.bodyType === 'cold_chain'
      ? '#e0f2fe'
      : params.bodyType === 'sweeper'
        ? '#d1fae5'
        : '#dbeafe';

  const ghostProps = isGhost
    ? { opacity: 0.28, transparent: true, color: '#f97316' }
    : {};

  const blindM = derived.frontBlindSpotM;

  return (
    <group>
      {/* 底盘车架 */}
      <mesh position={[chassisCenterX, chassisY, 0]} castShadow={!isGhost} receiveShadow={!isGhost}>
        <boxGeometry args={[CL, chassisThickness, CW]} />
        {isGhost ? (
          <meshBasicMaterial {...ghostProps} />
        ) : (
          <meshPhysicalMaterial color="#334155" roughness={0.45} metalness={0.2} />
        )}
        <Edges color={isGhost ? '#f97316' : '#64748b'} threshold={15} lineWidth={1} />
      </mesh>

      {/* 底盘中置电池包 */}
      {!isGhost && overlays.battery && (
        <mesh position={[(frontWheelX + rearWheelX) / 2, gc + packThickM / 2, 0]}>
          <boxGeometry args={[wb * 0.65, packThickM, CW * 0.78]} />
          <meshPhysicalMaterial color="#0c9a68" roughness={0.35} metalness={0.25} />
          <Edges color="#5bd0a2" threshold={15} lineWidth={1} />
        </mesh>
      )}

      {/* 货厢 / 上装 */}
      <mesh position={[cargoX, cargoY, 0]} castShadow={!isGhost} receiveShadow={!isGhost}>
        <boxGeometry args={[cL, cH, cW]} />
        {isGhost ? (
          <meshBasicMaterial {...ghostProps} />
        ) : (
          <meshPhysicalMaterial
            color={cargoColor}
            transparent
            opacity={0.76}
            roughness={0.35}
            metalness={0.08}
          />
        )}
        <Edges color={isGhost ? '#f97316' : dimBrand} threshold={15} lineWidth={1.2} />
      </mesh>

      {/* 冷链冷机外机（冷链形态细节） */}
      {!isGhost && params.bodyType === 'cold_chain' && (
        <mesh position={[cargoX + cL / 2 + 0.08, pH + cH - 0.22, 0]} castShadow>
          <boxGeometry args={[0.16, 0.34, Math.min(cW * 0.65, 0.9)]} />
          <meshPhysicalMaterial color="#94a3b8" roughness={0.3} metalness={0.5} />
          <Edges color="#475569" threshold={15} lineWidth={1} />
        </mesh>
      )}

      {/* 智驾前舱 */}
      <mesh position={[frontModuleX, frontModuleY, 0]} castShadow={!isGhost} receiveShadow={!isGhost}>
        <boxGeometry args={[fmL, fmH, CW]} />
        {isGhost ? (
          <meshBasicMaterial {...ghostProps} />
        ) : (
          <meshPhysicalMaterial color="#fdba74" roughness={0.38} metalness={0.12} />
        )}
        <Edges color={isGhost ? '#f97316' : '#d97706'} threshold={15} lineWidth={1.2} />
      </mesh>

      {/* 顶置激光雷达 + 前向补盲 */}
      {!isGhost && (
        <>
          <mesh position={[lidarX, lidarY + 0.055, 0]} castShadow>
            <cylinderGeometry args={[0.075, 0.085, 0.11, 24]} />
            <meshPhysicalMaterial color="#0f172a" roughness={0.25} metalness={0.7} />
          </mesh>
          {params.hasFrontBlindLidar && (
            <mesh position={[L / 2 + 0.02, pH + 0.12, 0]}>
              <boxGeometry args={[0.05, 0.08, 0.18]} />
              <meshPhysicalMaterial color="#0c9a68" roughness={0.3} metalness={0.5} />
            </mesh>
          )}
        </>
      )}

      {/* 四轮（真实轮径 + 胎宽） */}
      <group>
        <Wheel position={[frontWheelX, wr, tw / 2]} radius={wr} width={tireW} isGhost={isGhost} />
        <Wheel position={[frontWheelX, wr, -tw / 2]} radius={wr} width={tireW} isGhost={isGhost} />
        <Wheel position={[rearWheelX, wr, tw / 2]} radius={wr} width={tireW} isGhost={isGhost} />
        <Wheel position={[rearWheelX, wr, -tw / 2]} radius={wr} width={tireW} isGhost={isGhost} />
      </group>

      {/* 3D 近场盲区地面示意 */}
      {!isGhost && overlays.perception && blindM > 0.05 && (
        <group>
          <mesh position={[L / 2 + blindM / 2, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[blindM, CW * 0.9]} />
            <meshBasicMaterial color="#e5484d" transparent opacity={0.26} side={THREE.DoubleSide} />
          </mesh>
          <Line
            points={[
              [lidarX, lidarY, 0],
              [L / 2 + blindM, 0.02, 0],
            ]}
            color="#0c9a68"
            lineWidth={1.5}
          />
          <Billboard position={[L / 2 + blindM / 2, 0.25, 0]} follow>
            <Text
              fontSize={0.18}
              color="#e5484d"
              outlineWidth={0.02}
              outlineColor={labelOutline}
            >
              {`盲区 ${blindM}m`}
            </Text>
          </Billboard>
        </group>
      )}

      {/* 3D 尺寸标注 */}
      {!isGhost && overlays.dimensions && (
        <group>
          {annotationSettings.length && (
            <DimensionLine3D
              start={[L / 2, 0, groundZ]}
              end={[-L / 2, 0, groundZ]}
              label={`总长 ${Math.round(actualOverallLength || overallLength)}`}
              offset={[0, 0, 1.0]}
              color={dimBrand}
              outlineColor={labelOutline}
            />
          )}
          {annotationSettings.frame && (
            <DimensionLine3D
              start={[L / 2, 0, groundZ]}
              end={[L / 2 - CL, 0, groundZ]}
              label={`底盘 ${Math.round(chassisLength)}`}
              offset={[0, 0, 0.72]}
              color={dimMuted}
              outlineColor={labelOutline}
            />
          )}
          {annotationSettings.wheelbase && (
            <DimensionLine3D
              start={[frontWheelX, 0, groundZ]}
              end={[rearWheelX, 0, groundZ]}
              label={`轴距 ${Math.round(wheelbase)}`}
              offset={[0, 0, 0.44]}
              color={dimMuted}
              outlineColor={labelOutline}
            />
          )}
          {annotationSettings.overhangFront && (
            <DimensionLine3D
              start={[L / 2, 0, groundZ]}
              end={[frontWheelX, 0, groundZ]}
              label={`前悬 ${Math.round(chassisOverhangFront)}`}
              offset={[0, 0, 0.18]}
              color={dimMuted}
              outlineColor={labelOutline}
            />
          )}
          {annotationSettings.overhangRear && (
            <DimensionLine3D
              start={[rearWheelX, 0, groundZ]}
              end={[L / 2 - CL, 0, groundZ]}
              label={`后悬 ${Math.round(chassisOverhangRear)}`}
              offset={[0, 0, 0.18]}
              color={dimMuted}
              outlineColor={labelOutline}
            />
          )}
          {annotationSettings.cargoLength && (
            <DimensionLine3D
              start={[cargoX + cL / 2, cargoY + cH / 2 + 0.15, 0]}
              end={[cargoX - cL / 2, cargoY + cH / 2 + 0.15, 0]}
              label={`厢长 ${Math.round(cargoLength)}`}
              offset={[0, 0.18, 0]}
              color={dimBrand}
              outlineColor={labelOutline}
            />
          )}
          {annotationSettings.sensor && (
            <DimensionLine3D
              start={[frontModuleX + fmL / 2, fmH + pH + 0.18, CW / 2 + 0.1]}
              end={[frontModuleX - fmL / 2, fmH + pH + 0.18, CW / 2 + 0.1]}
              label={`智驾 ${Math.round(frontModuleLength)}`}
              color="#d97706"
              outlineColor={labelOutline}
            />
          )}
          {annotationSettings.cargoVolume && (
            <Billboard position={[cargoX, cargoY, 0]}>
              <Text
                fontSize={0.2}
                color={dimBrand}
                outlineWidth={0.022}
                outlineColor={labelOutline}
              >
                {`${innerCargoVolume} m³`}
              </Text>
            </Billboard>
          )}
          {annotationSettings.height && (
            <DimensionLine3D
              start={[-L / 2, 0, -groundZ]}
              end={[-L / 2, H, -groundZ]}
              label={`总高 ${Math.round(overallHeight)}`}
              offset={[-0.4, 0, 0]}
              color={dimBrand}
              outlineColor={labelOutline}
            />
          )}
          {annotationSettings.deck && (
            <DimensionLine3D
              start={[L / 2, 0, -groundZ]}
              end={[L / 2, pH, -groundZ]}
              label={`货台 ${Math.round(platformHeight)}`}
              offset={[0.4, 0, 0]}
              color={dimMuted}
              outlineColor={labelOutline}
            />
          )}
          {annotationSettings.width && (
            <DimensionLine3D
              start={[L / 2 + 0.25, H + 0.2, W / 2]}
              end={[L / 2 + 0.25, H + 0.2, -W / 2]}
              label={`总宽 ${Math.round(overallWidth)}`}
              offset={[0, 0.2, 0]}
              color={dimBrand}
              outlineColor={labelOutline}
            />
          )}
          {annotationSettings.trackWidth && (
            <DimensionLine3D
              start={[frontWheelX, wr + 0.45, tw / 2]}
              end={[frontWheelX, wr + 0.45, -tw / 2]}
              label={`轮距 ${Math.round(trackWidth)}`}
              color={dimMuted}
              outlineColor={labelOutline}
            />
          )}
        </group>
      )}
    </group>
  );
};

const VehicleScene = ({
  configs,
  annotationSettings,
  overlays,
  isDark,
}: {
  configs: DisplayConfig[];
  annotationSettings: AnnotationSettings;
  overlays: CanvasOverlays;
  isDark: boolean;
}) => {
  const spacing = 4.2;
  const totalWidth = (configs.length - 1) * spacing;
  const startZ = -totalWidth / 2;
  const maxL = Math.max(...configs.map(c => mm2m(c.params.actualOverallLength || c.params.overallLength)));
  const cameraDistance = Math.max(maxL * 1.75, 5.8) + (configs.length > 1 ? configs.length * 1.8 : 0);

  return (
    <>
      <PerspectiveCamera
        makeDefault
        position={[cameraDistance, cameraDistance * 0.72, cameraDistance]}
        fov={42}
        near={0.1}
        far={120}
      />
      <OrbitControls makeDefault minDistance={2} maxDistance={40} enablePan target={[0, 0.9, 0]} />

      <ambientLight intensity={isDark ? 0.5 : 0.45} />
      <directionalLight
        position={[10, 15, 10]}
        intensity={1.2}
        castShadow
        shadow-mapSize={[2048, 2048]}
      />
      <directionalLight position={[-6, 6, -6]} intensity={0.45} />

      <Environment resolution={256}>
        <group rotation={[-Math.PI / 3, 0, 1]}>
          <Lightformer form="circle" intensity={4} position={[0, 5, -9]} scale={2} />
          <Lightformer form="rect" intensity={2} position={[5, 1, -1]} scale={[3, 2, 1]} />
          <Lightformer form="rect" intensity={1.5} position={[-5, 2, 2]} scale={[3, 2, 1]} />
          <Lightformer form="rect" intensity={1} position={[0, 8, 4]} scale={[4, 2, 1]} />
        </group>
      </Environment>

      <Grid
        position={[0, 0, 0]}
        args={[40, 40]}
        cellSize={0.5}
        cellThickness={0.5}
        cellColor={isDark ? '#1e293b' : '#cbd5e1'}
        sectionSize={2}
        sectionThickness={1}
        sectionColor={isDark ? '#334155' : '#94a3b8'}
        fadeDistance={48}
        fadeStrength={1}
        followCamera={false}
      />

      <ContactShadows position={[0, 0, 0]} opacity={isDark ? 0.55 : 0.35} scale={30} blur={2} far={5} />

      <Suspense fallback={null}>
        {configs.map((config, index) => {
          const zOffset = startZ + index * spacing;
          return (
            <group key={config.id || index} position={[0, 0, zOffset]}>
              <Html position={[0, mm2m(config.params.overallHeight) + 1.2, 0]} center>
                <div
                  className="px-2.5 py-1 rounded-full font-medium whitespace-nowrap pointer-events-none border"
                  style={{
                    background: index === 0 ? 'var(--brand-fill)' : 'var(--surface-elevated)',
                    color: index === 0 ? 'var(--text-on-brand)' : 'var(--text-1)',
                    borderColor: index === 0 ? 'var(--brand-fill)' : 'var(--border-popover)',
                    fontSize: 12,
                  }}
                >
                  {index === 0 ? '当前设计方案' : `#${index} ${config.name}`}
                </div>
              </Html>

              <VehicleModel
                params={config.params}
                isGhost={false}
                isDark={isDark}
                overlays={overlays}
                annotationSettings={annotationSettings}
              />
            </group>
          );
        })}
      </Suspense>
    </>
  );
};

const Vehicle3D = ({
  params,
  overlays,
  selectedSlots = [],
}: {
  params: VehicleParams;
  overlays: CanvasOverlays;
  selectedSlots?: SavedConfig[];
}) => {
  const isDark = useThemeStore(s => s.isDarkMode);
  const [annotationSettings, setAnnotationSettings] = useState<AnnotationSettings>(DEFAULT_ANNOTATIONS);

  const displayConfigs: DisplayConfig[] = [
    { id: 'current', name: '当前设计', params },
    ...selectedSlots,
  ];

  return (
    <div
      className="w-full h-full relative"
      style={{ background: isDark ? '#0E131B' : '#EEF2F7' }}
    >
      <AnnotationControlPanel settings={annotationSettings} onChange={setAnnotationSettings} />

      <Canvas shadows dpr={[1, 2]}>
        <VehicleScene
          configs={displayConfigs}
          annotationSettings={annotationSettings}
          overlays={overlays}
          isDark={isDark}
        />
      </Canvas>

      <div
        className="px-2.5 py-1 rounded-md border pointer-events-none select-none"
        style={{
          position: 'absolute',
          bottom: 12,
          left: 12,
          background: 'var(--surface-elevated)',
          borderColor: 'var(--border-popover)',
          color: 'var(--text-2)',
          fontSize: 11,
          fontFamily: 'var(--font-mono)',
        }}
      >
        左键旋转 · 右键平移 · 滚轮缩放
      </div>
    </div>
  );
};

export default Vehicle3D;
