import { Quaternion, Vector3 } from 'three';
import { LIGHT_DOCK_PALETTE as P } from '../../../design-tokens';
import { mechanismLinks, type Link } from '../../../utils/dockFit/linkage';
import { toThreeVec3 } from '../../../utils/dockFit/math3d';
import type { DockFitScenario, DockPoseSnapshot } from '../../../utils/dockFit/types';

function LinkBody({ link, yaw, armLength }: { link: Link; yaw: number; armLength: number }) {
  const { a, b, kind } = link;
  const start = new Vector3(...toThreeVec3(a));
  const end = new Vector3(...toThreeVec3(b));
  const delta = end.clone().sub(start);
  const length = delta.length();
  const axis = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), delta.normalize());
  const hydraulic = kind === 'tilt' || kind === 'lift';
  const beam = kind === 'beam';
  const barrel = Math.min(length * 0.95, kind === 'tilt' ? 0.275 : armLength * 0.00046);
  const color = kind === 'tilt' ? P.lipTop : P.deckBody;
  return (
    <>
      <group position={start} quaternion={axis}>
        {hydraulic ? (
          <>
            {/* 镀铬镜面活塞杆 */}
            <mesh position={[0, length / 2, 0]} scale={[1, length, 1]} castShadow>
              <cylinderGeometry args={[0.017, 0.017, 1, 24]} />
              <meshStandardMaterial color={P.chromeRod} roughness={0.14} metalness={0.88} />
            </mesh>
            {/* 涂装缸筒 */}
            <mesh position={[0, barrel / 2, 0]} scale={[1, barrel, 1]} castShadow>
              <cylinderGeometry args={[0.035, 0.035, 1, 24]} />
              <meshStandardMaterial color={color} roughness={0.28} metalness={0.42} />
            </mesh>
            {/* 缸口密封压盖与防尘圈 */}
            <mesh position={[0, barrel - 0.014, 0]}>
              <cylinderGeometry args={[0.04, 0.04, 0.03, 24]} />
              <meshStandardMaterial color={P.hazardDark} roughness={0.42} metalness={0.62} />
            </mesh>
          </>
        ) : (
          <mesh position={[0, length / 2, 0]} scale={[1, length, 1]} castShadow receiveShadow>
            <boxGeometry args={[beam ? 0.105 : 0.058, 1, beam ? 0.105 : 0.05]} />
            <meshStandardMaterial
              color={kind === 'arm' ? P.deckBody : P.vehicleFrame}
              roughness={kind === 'arm' ? 0.38 : 0.5}
              metalness={0.46}
            />
          </mesh>
        )}
      </group>
      {!beam &&
        kind !== 'bracket' &&
        [start, end].map((point, i) => (
          <group key={i} position={point} rotation={[0, yaw, 0]}>
            <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
              <cylinderGeometry args={[0.039, 0.039, hydraulic ? 0.088 : 0.112, 22]} />
              <meshStandardMaterial color={P.hazardDark} roughness={0.46} metalness={0.6} />
            </mesh>
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.022, 0.022, hydraulic ? 0.095 : 0.118, 16]} />
              <meshStandardMaterial color={P.chromeRod} metalness={0.85} roughness={0.18} />
            </mesh>
          </group>
        ))}
    </>
  );
}

export function HydraulicLift({ scenario, pose }: { scenario: DockFitScenario; pose: DockPoseSnapshot }) {
  return (
    <group>
      {mechanismLinks(scenario, pose).map((link, i) => (
        <LinkBody
          link={link}
          key={i}
          yaw={(pose.vehicleYawDeg * Math.PI) / 180}
          armLength={scenario.tailgate.armLengthMm}
        />
      ))}
    </group>
  );
}
