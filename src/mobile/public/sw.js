// VPW 手机查看 + 离线现场调研 PWA App Shell Service Worker
// 原则（ADR-0004）：仅缓存前端静态外壳，绝不缓存 `/api/*` 业务数据；
// 构建期自动注入带 hash 的全部静态资源清单，确保冷库/断网环境下离线直进「调研」Tab 不白屏。

const CACHE_NAME = '__VPW_SW_CACHE__';
const PRECACHE_ASSETS = /*__VPW_SW_PRECACHE__*/ ['./', './index.html', './manifest.webmanifest', './icon.svg', './apple-touch-icon.png', './icon-192.png', './icon-512.png', './maskable-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS).catch(() => {}))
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

  // 页面导航：网络优先，离线或 502/503/504 时回退缓存的 App Shell，由前端接管离线与现场调研界面
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && res.headers.get('content-type')?.includes('text/html')) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy)).catch(() => {});
            return res;
          }
          if (res.status >= 502 && res.status <= 504) {
            return caches.match('./index.html').then((cached) => cached || res);
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || new Response('离线中', { status: 503 })))
    );
    return;
  }

  // 开发环境没有构建指纹，同名图标交给浏览器重新验证。
  const isIcon = /\/(icon\.svg|apple-touch-icon\.png|icon-192\.png|icon-512\.png|maskable-512\.png)$/.test(url.pathname);
  if (isIcon && CACHE_NAME.startsWith('__')) return;

  // 静态资源（JS/CSS/图标）：缓存优先并后台补齐
  if (isIcon || url.pathname.includes('/assets/') || url.pathname.endsWith('.svg') || url.pathname.endsWith('.webmanifest')) {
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
