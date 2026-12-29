// 后台 Web Worker：执行最大可容纳长方体与门扇中途碰撞扫描，按 requestId 丢弃过期结果。

import { resolveBoxGeometry } from '../utils/cargoBox/boxModel';
import { scanDoorCollisions } from '../utils/cargoBox/collision';
import { solveMaxInscribedCuboid } from '../utils/cargoBox/measurements';
import type { CargoScheme } from '../utils/cargoBox/types';

export interface CargoWorkerRequest {
  requestId: number;
  task: 'cuboid' | 'collision' | 'both';
  scheme: CargoScheme;
}

export interface CargoWorkerResponse {
  requestId: number;
  cuboid?: ReturnType<typeof solveMaxInscribedCuboid>;
  collision?: ReturnType<typeof scanDoorCollisions>;
}

interface WorkerScopeLike {
  onmessage: ((e: MessageEvent<CargoWorkerRequest>) => void) | null;
  postMessage: (msg: CargoWorkerResponse) => void;
}

const ctx = self as unknown as WorkerScopeLike;

let latestRequestId = 0;

ctx.onmessage = (e: MessageEvent<CargoWorkerRequest>) => {
  const { requestId, task, scheme } = e.data;
  latestRequestId = Math.max(latestRequestId, requestId);

  const boxGeo = resolveBoxGeometry(scheme.box);
  const res: CargoWorkerResponse = { requestId };

  if (task === 'cuboid' || task === 'both') {
    res.cuboid = solveMaxInscribedCuboid(scheme, boxGeo, {
      shouldCancel: () => requestId < latestRequestId,
    });
    if (requestId < latestRequestId) return;
  }

  if (task === 'collision' || task === 'both') {
    res.collision = scanDoorCollisions(scheme, boxGeo);
    if (requestId < latestRequestId) return;
  }

  ctx.postMessage(res);
};
