import { useMemo } from 'react';
import { LIGHT_DOCK_PALETTE as P } from '../../../design-tokens';
import { toThreeVec3, transformPoint } from '../../../utils/dockFit/math3d';
import { shoulderGap } from '../../../utils/dockFit/notch';
import { plainDockMode, rampEnd, site, truck } from '../../../utils/dockFit/ramp';
import type { DockFitScenario, DockPoseSnapshot } from '../../../utils/dockFit/types';
import { getHazardStripeTexture } from './dockTextures';

// 轮廓装饰与工业安全警示条纹（不参与碰撞计算，随车厢、主板、月台各自局部坐标移动）
export function VehicleTrim({
  scenario,
  pose,
  xray = false,
}: {
  scenario: DockFitScenario;
  pose: DockPoseSnapshot;
  xray?: boolean;
}) {
  const v = truck(scenario);
  const rearAxle = v.rearOverhangMm / 1000;
  const frontAxle = rearAxle + v.wheelbaseMm / 1000;
  const b = site(scenario);
  const length = Math.max(800, v.cargoLengthMm) / 1000;
  const height = Math.max(600, v.cargoHeightMm) / 1000;
  const width = (v.overallWidthMm ?? 1920) / 1000;
  const hingeWidth = (scenario.lip.widthMm ?? scenario.deck.widthMm ?? 1900) / 1000;
  const hingeH = scenario.lip.hingeBumpHeightMm;
  const railHeight = Math.max(0.05, (v.cargoFloorHeightMm ?? 1000) / 1000 - v.wheelRadiusMm / 1000 - 0.09);
  // 货厢短于轴距时，车架依然连到前桥。只补视觉连接，不改变干涉包络。
  const frameEnd = Math.max(length, frontAxle + 0.16);
  const frameStart = Math.min(length * 0.12, rearAxle);
  const dockH = (b.dockHeightMm ?? 1100) / 1000;
  const hazardTex = useMemo(() => getHazardStripeTexture(), []);
  const endRamp = rampEnd(scenario) / 1000;
  const railTrackHalf = b.railTrackMm / 2000;
  const railWidth = b.railWidthMm / 1000;
  const rampH = b.rampHeightMm / 1000;
  const rampStart = b.rampOffsetMm / 1000;
  const rampFlatEnd = (b.rampOffsetMm + b.rampFlatMm) / 1000;

  return (
    <>
      <group
        position={toThreeVec3(pose.vehicleRearCenter)}
        rotation={[0, (pose.vehicleYawDeg * Math.PI) / 180, (pose.vehiclePitchDeg * Math.PI) / 180, 'YXZ']}
      >
        <mesh position={[length / 2, height, 0]} castShadow={!xray}>
          <boxGeometry args={[length, 0.06, width]} />
          <meshStandardMaterial
            color={P.vehicleBody}
            roughness={0.28}
            metalness={0.08}
            transparent={xray}
            opacity={xray ? 0.2 : 1}
          />
        </mesh>
        <mesh position={[0, height - 0.055, 0]}>
          <boxGeometry args={[0.08, 0.13, width]} />
          <meshStandardMaterial color={P.vehicleFrame} roughness={0.44} metalness={0.42} />
        </mesh>
        <mesh position={[(frameStart + frameEnd) / 2, -0.09 - railHeight / 2, 0]}>
          <boxGeometry args={[frameEnd - frameStart, railHeight, width * 0.46]} />
          <meshStandardMaterial color={P.vehicleFrame} roughness={0.55} metalness={0.35} />
        </mesh>
        {[rearAxle, frontAxle].map((x, axle) => (
          <mesh key={axle} position={[x, -0.09 - railHeight, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.06, 0.06, (axle ? v.frontTrackMm : v.rearTrackMm) / 1000, 16]} />
            <meshStandardMaterial color={P.vehicleFrame} roughness={0.6} metalness={0.35} />
          </mesh>
        ))}
        {[-1, 1].map((sign) => (
          <group key={sign} position={[0, 0, sign * (width / 2 - 0.035)]}>
            <mesh position={[0, height / 2, 0]}>
              <boxGeometry args={[0.036, height, 0.074]} />
              <meshStandardMaterial color={P.vehicleFrame} roughness={0.42} metalness={0.48} />
            </mesh>
            {[0.14, 0.45, 0.83].map((frac) => (
              <mesh key={frac} position={[-0.021, height * frac, 0]}>
                <boxGeometry args={[0.01, 0.14, 0.046]} />
                <meshStandardMaterial color={P.lipTop} roughness={0.32} metalness={0.36} />
              </mesh>
            ))}
          </group>
        ))}
      </group>

      {/* 月台前沿混凝土黄黑警示带（普货水泥台整面连续；有地坑工况仅贴两侧肩台端面） */}
      {(() => {
        const deckHalfW = shoulderGap(scenario) / 2;
        const latOff = scenario.deck.lateralOffsetMm;
        const bayOpenW = b.openingWidthMm ?? 2600;
        const wallHalfW = Math.max(bayOpenW / 2 + 600, 1800, deckHalfW + Math.abs(latOff) + 600);
        const spans: Array<[number, number]> = plainDockMode(scenario)
          ? [[-wallHalfW, wallHalfW]]
          : [
              [deckHalfW + latOff, wallHalfW],
              [-wallHalfW, -deckHalfW + latOff],
            ];
        return spans.map(([yMin, yMax], idx) => {
          const spanMm = yMax - yMin;
          if (spanMm <= 40) return null;
          const yMidMm = (yMin + yMax) / 2;
          return (
            <mesh
              key={`shoulder-hazard-${idx}`}
              position={[0.004, dockH - 0.024, yMidMm === 0 ? 0 : -yMidMm / 1000]}
            >
              <boxGeometry args={[0.008, 0.048, spanMm / 1000]} />
              <meshStandardMaterial
                map={hazardTex ?? undefined}
                color={hazardTex ? P.white : P.hazardAmber}
                roughness={0.62}
              />
            </mesh>
          );
        });
      })()}

      {/* 双钢台平直段外侧黄黑安全边条 */}
      {rampH > 0 &&
        [-1, 1].map((side) => (
          <mesh
            key={`rail-stripe-${side}`}
            position={[(rampStart + rampFlatEnd) / 2, rampH - 0.016, side * (railTrackHalf + railWidth / 2 + 0.004)]}
          >
            <boxGeometry args={[Math.max(0.1, rampFlatEnd - rampStart), 0.032, 0.008]} />
            <meshStandardMaterial
              map={hazardTex ?? undefined}
              color={hazardTex ? P.white : P.hazardAmber}
              roughness={0.6}
            />
          </mesh>
        ))}

      {/* 钢台坡脚参考线 */}
      {rampH > 0 && (
        <mesh position={[endRamp, 0.003, 0]}>
          <boxGeometry args={[0.035, 0.004, b.railTrackMm / 1000 + railWidth]} />
          <meshBasicMaterial color={P.hazardAmber} />
        </mesh>
      )}

      {/* 主板前排铰链金属销（普货水泥台无主板铰链） */}
      {!plainDockMode(scenario) && hingeH > 2 &&
        Array.from({ length: 12 }, (_, i) => (
          <mesh
            key={i}
            rotation={[Math.PI / 2, 0, 0]}
            position={toThreeVec3(
              transformPoint(pose.deckTransform, [
                (scenario.deck.lengthMm ?? 2000) - 10,
                ((i - 5.5) * hingeWidth * 1000) / 12,
                hingeH,
              ]),
            )}
          >
            <cylinderGeometry args={[0.019, 0.019, hingeWidth / 13, 16, 1, false, 0, Math.PI * 2]} />
            <meshStandardMaterial color={P.chromeRod} metalness={0.78} roughness={0.22} />
          </mesh>
        ))}
    </>
  );
}
