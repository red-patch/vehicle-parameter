// 轻量程序化工业纹理（纯 Canvas 256x256 单例缓存，零外部图片依赖，遵循 LIGHT_DOCK_PALETTE）

import * as THREE from 'three';
import { LIGHT_DOCK_PALETTE as P } from '../../../design-tokens';

let cachedTreadBump: THREE.CanvasTexture | null = null;
let cachedConcrete: THREE.CanvasTexture | null = null;
let cachedHazard: THREE.CanvasTexture | null = null;
let cachedFloor: THREE.CanvasTexture | null = null;

function makeCanvas(size = 256): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return [canvas, ctx];
}

function finalizeTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

/** 菱形花纹防滑钢板凹凸贴图（主板 / 液压尾板） */
export function getTreadBumpTexture(): THREE.CanvasTexture | null {
  if (cachedTreadBump) return cachedTreadBump;
  const made = makeCanvas(256);
  if (!made) return null;
  const [canvas, ctx] = made;
  ctx.fillStyle = P.concreteDark;
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = P.white;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  const step = 32;
  for (let y = 0; y < 256; y += step) {
    for (let x = 0; x < 256; x += step) {
      const flip = ((x / step + y / step) & 1) === 0;
      ctx.beginPath();
      if (flip) {
        ctx.moveTo(x + 8, y + 8);
        ctx.lineTo(x + 24, y + 24);
      } else {
        ctx.moveTo(x + 24, y + 8);
        ctx.lineTo(x + 8, y + 24);
      }
      ctx.stroke();
    }
  }
  cachedTreadBump = finalizeTexture(canvas, 3, 3);
  return cachedTreadBump;
}

/** 微颗粒混凝土地台肌理 */
export function getConcreteTexture(): THREE.CanvasTexture | null {
  if (cachedConcrete) return cachedConcrete;
  const made = makeCanvas(256);
  if (!made) return null;
  const [canvas, ctx] = made;
  ctx.fillStyle = P.concrete;
  ctx.fillRect(0, 0, 256, 256);

  // 确定性伪随机斑点与模板接缝，避免闪烁与依赖 Math.random
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 1400; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 0.8 + rand() * 2.1;
    ctx.fillStyle = i % 3 === 0 ? P.concreteGrain : P.floorTile;
    ctx.globalAlpha = 0.16 + rand() * 0.14;
    ctx.fillRect(x, y, r, r);
  }
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = P.concreteStroke;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(0, 0, 256, 128);
  ctx.strokeRect(0, 128, 256, 128);
  ctx.globalAlpha = 1;

  cachedConcrete = finalizeTexture(canvas, 2, 2);
  return cachedConcrete;
}

/** 黄黑工业安全警示细斜纹（月台前沿 / 钢台侧缘 / 防撞块护边） */
export function getHazardStripeTexture(): THREE.CanvasTexture | null {
  if (cachedHazard) return cachedHazard;
  const made = makeCanvas(128);
  if (!made) return null;
  const [canvas, ctx] = made;
  ctx.fillStyle = P.hazardAmber;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = P.hazardDark;
  const stripeW = 24;
  for (let x = -128; x < 256; x += stripeW * 2) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + stripeW, 0);
    ctx.lineTo(x + stripeW - 128, 128);
    ctx.lineTo(x - 128, 128);
    ctx.closePath();
    ctx.fill();
  }
  cachedHazard = finalizeTexture(canvas, 6, 1);
  return cachedHazard;
}

/** 清爽仓储环氧地坪分缝贴图 */
export function getFloorTileTexture(): THREE.CanvasTexture | null {
  if (cachedFloor) return cachedFloor;
  const made = makeCanvas(256);
  if (!made) return null;
  const [canvas, ctx] = made;
  ctx.fillStyle = P.floorTile;
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = P.gridMinor;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 254, 254);
  ctx.strokeStyle = P.gridMajor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 256);
  ctx.moveTo(0, 128);
  ctx.lineTo(256, 128);
  ctx.stroke();
  cachedFloor = finalizeTexture(canvas, 12, 12);
  return cachedFloor;
}
