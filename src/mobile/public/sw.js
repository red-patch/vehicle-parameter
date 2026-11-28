// VPW 手机查看 PWA App Shell Service Worker
// 原则（ADR-0004）：仅缓存前端静态外壳，绝不缓存 `/api/*` 业务数据；
// 电脑休眠或网络中断时，让前端稳定拉起并渲染中文离线态（及用户显式开启的收藏快照）。

const CACHE_NAME = 'vpw-mobile-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(['./', './index.html', './manifest.webmanifest']).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // 业务接口永不缓存：保证数据主权与撤销即时生效
  if (url.pathname.includes('/api/')) {
    return;
  }

  // 页面导航：网络优先，离线或 503（中继离线/桌面暂停）时回退外壳，由前端接管离线界面
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && res.headers.get('content-type')?.includes('text/html')) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy)).catch(() => {});
            return res;
          }
          // 中继返回 502/503/504 JSON 离线页时回退缓存的 App Shell
          if (res.status >= 502 && res.status <= 504) {
            return caches.match('./index.html').then((cached) => cached || res);
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || new Response('离线中', { status: 503 })))
    );
    return;
  }

  // 静态资源（JS/CSS/图标）：缓存优先并后台刷新
  if (url.pathname.includes('/assets/') || url.pathname.endsWith('.svg') || url.pathname.endsWith('.webmanifest')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
  }
});
