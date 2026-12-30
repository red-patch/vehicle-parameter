import { useEffect, useMemo } from 'react';
import { BoxGeometry, EdgesGeometry, Color, Matrix4, Vector3 } from 'three';
import { RoundedBox } from '@react-three/drei';
import type { DoorLeafPose, HingeSide } from '../../../utils/cargoBox';
import { getCargoPalette } from '../../../design-tokens';

type Props = {
  poly: DoorLeafPose['polyhedra'][number];
  hinge?: HingeSide;
  color: string;
  selected: boolean;
  drawing: boolean;
  ghost: boolean;
  onClick: () => void;
};

// 用原生线段保留镜像门扇的棱线，避免反向局部坐标下线带被背面剔除。
function LeafEdges({ w, h, d, color, ghost }: { w: number; h: number; d: number; color: string; ghost: boolean }) {
  const edges = useMemo(() => {
    const box = new BoxGeometry(w, h, d);
    const geometry = new EdgesGeometry(box);
    box.dispose();
    return geometry;
  }, [w, h, d]);
  useEffect(() => () => edges.dispose(), [edges]);
  return (
    <lineSegments geometry={edges} raycast={() => null}>
      <lineBasicMaterial color={color} transparent opacity={ghost ? 0.55 : 1} />
    </lineSegments>
  );
}

// 以运动学顶点构造门扇局部系，包边、压筋与五金均随门运动，不参与尺寸和碰撞计算。
export function CargoDoorMesh({ poly, hinge, color, selected, drawing, ghost, onClick }: Props) {
  const { matrix, w, h, d } = useMemo(() => {
    const p = poly.vertices.map(([x, y, z]) => new Vector3(x, z, -y).multiplyScalar(0.001));
    const [u, v, n] = [1, 3, 4].map((i) => p[i].clone().sub(p[0]));
    const size = { w: u.length(), h: v.length(), d: n.length() };
    const matrix = new Matrix4().makeBasis(u.normalize(), v.normalize(), n.normalize());
    matrix.setPosition(p[0].lerp(p[6], 0.5));
    return { matrix, ...size };
  }, [poly]);
  const metal = getCargoPalette(false);
  const finish = new Color(metal.panelInner).lerp(new Color(color), selected ? 0.95 : 0.4);
  const trim = selected ? color : metal.sill;
  const detail = poly.partKind === 'leaf' && w > 0.32 && h > 0.45 && !ghost;
  const swing = hinge === 'left' || hinge === 'front' || hinge === 'right' || hinge === 'rear';
  const sign = hinge === 'left' || hinge === 'front' ? -1 : 1;
  const z = d / 2;
  if (Math.min(w, h, d) <= 0) return null;

  if (drawing)
    return (
      <mesh
        matrix={matrix}
        matrixAutoUpdate={false}
        onClick={(event) => {
          if (event.delta < 5) {
            event.stopPropagation();
            onClick();
          }
        }}
      >
        <boxGeometry args={[w, h, d]} />
        <meshBasicMaterial
          toneMapped={false}
          color={selected ? color : poly.partKind==='wing_roof'?metal.panelCut:metal.white}
          transparent={ghost}
          opacity={ghost ? 0.22 : 1}
          depthWrite={!ghost}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
        />
        {detail && <mesh position={[0,0,z+0.001]}>
          <boxGeometry args={[w-0.055,h-0.055,0.002]}/>
          <meshBasicMaterial color={metal.panelInner} toneMapped={false}/>
          <LeafEdges w={w-0.055} h={h-0.055} d={0.002} color={metal.dimMuted} ghost={false}/>
        </mesh>}
        <LeafEdges w={w} h={h} d={d} color={selected ? color : metal.dimLine} ghost={ghost} />
      </mesh>
    );
  return (
    <group
      matrix={matrix}
      matrixAutoUpdate={false}
      onClick={(e) => {
        if (e.delta < 5) {
          e.stopPropagation();
          onClick();
        }
      }}
    >
      <RoundedBox
        args={[w, h, d]}
        radius={Math.min(0.009, w / 4, h / 4, d / 4)}
        smoothness={2}
        castShadow={!ghost}
        receiveShadow
      >
        <meshStandardMaterial
          color={detail ? trim : finish}
          roughness={0.32}
          metalness={0.48}
          transparent={ghost}
          opacity={ghost ? 0.18 : 1}
          depthWrite={!ghost}
        />
      </RoundedBox>
      {poly.partKind === 'wing_roof' && !ghost && w > 0.25 && (
        <group position={[0, h / 2, -z]}>
          <mesh rotation-z={Math.PI / 2}>
            <cylinderGeometry args={[0.015, 0.015, w - 0.04, 16]} />
            <meshStandardMaterial color={metal.frame} roughness={0.32} metalness={0.65} />
          </mesh>
          {[-0.38, 0, 0.38].map((offset) => (
            <mesh key={offset} position={[offset * w, 0, 0]} rotation-z={Math.PI / 2}>
              <cylinderGeometry args={[0.021, 0.021, 0.09, 16]} />
              <meshStandardMaterial color={metal.floorTop} roughness={0.3} metalness={0.65} />
            </mesh>
          ))}
        </group>
      )}
      {detail && (
        <>
          <RoundedBox args={[w - 0.042, h - 0.042, 0.012]} radius={0.005} smoothness={2} position={[0, 0, z]}>
            <meshStandardMaterial color={metal.wheelFill} roughness={0.74} />
          </RoundedBox>
          <RoundedBox
            args={[w - 0.064, h - 0.064, 0.016]}
            radius={0.007}
            smoothness={2}
            position={[0, 0, z + 0.004]}
            receiveShadow
          >
            <meshPhysicalMaterial color={finish} metalness={0.24} roughness={0.31} clearcoat={0.38} />
          </RoundedBox>
          {[-0.31, 0, 0.31].map((offset) => (
            <RoundedBox
              key={offset}
              args={[w - 0.16, 0.022, 0.014]}
              radius={0.006}
              smoothness={2}
              position={[0, h * offset, z + 0.011]}
              castShadow
            >
              <meshStandardMaterial color={finish} metalness={0.45} roughness={0.35} />
            </RoundedBox>
          ))}
          {swing &&
            [-0.38, 0, 0.38].map((offset) => (
              <group key={offset} position={[sign * (w / 2 - 0.065), h * offset, z + 0.022]}>
                <RoundedBox args={[0.125, 0.052, 0.018]} radius={0.006} smoothness={2} castShadow>
                  <meshStandardMaterial color={metal.floorTop} metalness={0.75} roughness={0.28} />
                </RoundedBox>
                <mesh position={[sign * 0.053, 0, 0.008]}>
                  <cylinderGeometry args={[0.014, 0.014, 0.084, 16]} />
                  <meshStandardMaterial color={metal.frame} metalness={0.6} roughness={0.3} />
                </mesh>
              </group>
            ))}
          <group
            position={[
              swing ? -sign * (w / 2 - 0.113) : 0,
              swing ? -h * 0.14 : hinge === 'bottom' ? h / 2 - 0.14 : -h / 2 + 0.14,
              z + 0.018,
            ]}
          >
            <RoundedBox args={[0.148, 0.086, 0.023]} radius={0.01} smoothness={2} castShadow>
              <meshStandardMaterial color={metal.chassisStroke} metalness={0.52} roughness={0.34} />
            </RoundedBox>
            <RoundedBox args={[0.1, 0.021, 0.019]} radius={0.008} smoothness={2} position={[0, 0.012, 0.013]}>
              <meshStandardMaterial color={metal.floorTop} metalness={0.66} roughness={0.26} />
            </RoundedBox>
          </group>
        </>
      )}
    </group>
  );
}
