import type { GeoPoint } from '../../utils/fieldSurvey';

/**
 * 轻量触觉反馈封装：
 * - 优先使用 Vibration API（Android / 支持设备）；
 * - 在 iOS 18+ Safari 上通过临时隐藏 <input type="checkbox" switch> label click 触发 Taptic 轻震；
 * - 旧版或不支持环境静默降级，绝不抛错。
 */
export function triggerHaptic(kind: 'light' | 'medium' = 'light'): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(kind === 'medium' ? 18 : 10);
      return;
    } catch {
      // 忽略权限/沙盒限制
    }
  }
  if (typeof document === 'undefined') return;
  try {
    const label = document.createElement('label');
    label.style.position = 'fixed';
    label.style.opacity = '0';
    label.style.pointerEvents = 'none';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    label.appendChild(input);
    document.body.appendChild(label);
    label.click();
    document.body.removeChild(label);
  } catch {
    // 静默降级
  }
}

/**
 * 现场直拍无 EXIF GPS 时尝试读取设备当前定位（4s 超时，失败静默返回 undefined）。
 */
export function getCurrentGeoPoint(timeoutMs = 4000): Promise<GeoPoint | undefined> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = (val: GeoPoint | undefined) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = window.setTimeout(() => done(undefined), timeoutMs + 250);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        window.clearTimeout(timer);
        done({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          altM: typeof pos.coords.altitude === 'number' ? pos.coords.altitude : undefined,
          accuracyM: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : undefined,
          source: 'geolocation',
        });
      },
      () => {
        window.clearTimeout(timer);
        done(undefined);
      },
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 60_000 },
    );
  });
}
