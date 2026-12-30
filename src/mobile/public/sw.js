// VPW 手机查看 + 离线现场调研 PWA App Shell Service Worker
// 原则（ADR-0004）：仅缓存前端静态外壳，绝不缓存 `/api/*` 业务数据；
// 构建期自动注入带 hash 的全部静态资源清单，确保冷库/断网环境下离线直进「调研」Tab 不白屏。

const CACHE_NAME = '__VPW_SW_CACHE__';
const PRECACHE_ASSETS = /*__VPW_SW_PRECACHE__*/ ['./', './index.html', './manifest.webmanifest', './icon.svg', './apple-touch-icon.png', './icon-192.png', './icon-512.png', './maskable-512.png'];
const LABS_CACHE_NAME = '__VPW_SW_LABS_CACHE__';
const LABS_ASSETS = /*__VPW_SW_LABS_ASSETS__*/ [];
const LABS_ASSET_SET = new Set(LABS_ASSETS.map((p) => p.replace(/^\.?\//, '/')));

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
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== LABS_CACHE_NAME)
          .map((k) => caches.delete(k)),
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // 业务接口与版本探测文件永不缓存：保证数据主权、撤销即时生效与新版及时发现
  if (url.pathname.includes('/api/') || url.pathname.endsWith('/version.json')) {
    return;
  }

  // 页面导航：无 ?pair= 且已有缓存时走 Stale-While-Revalidate（<5ms 秒开外壳，后台静默更新）；
  // 首次无缓存或带 ?pair= 配对参数时仍走网络优先 + 离线回退。
  if (req.mode === 'navigate') {
    const hasPairParam = url.searchParams.has('pair');
    const revalidate = () =>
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
        .catch(() => caches.match('./index.html').then((cached) => cached || new Response('离线中', { status: 503 })));

    if (!hasPairParam) {
      event.respondWith(
        caches.match('./index.html').then((cached) => {
          if (cached) {
            event.waitUntil(revalidate());
            return cached;
          }
          return revalidate();
        })
      );
    } else {
      event.respondWith(revalidate());
    }
    return;
  }

  // 开发环境没有构建指纹，同名图标交给浏览器重新验证。
  const isIcon = /\/(icon\.svg|apple-touch-icon\.png|icon-192\.png|icon-512\.png|maskable-512\.png)$/.test(url.pathname);
  if (isIcon && CACHE_NAME.startsWith('__')) return;

  // 静态资源（JS/CSS/图标）：两级缓存（Tier 1 核心壳 / Tier 2 按需实验室）
  if (isIcon || url.pathname.includes('/assets/') || url.pathname.endsWith('.svg') || url.pathname.endsWith('.webmanifest')) {
    const isLabAsset = [...LABS_ASSET_SET].some((suffix) => url.pathname.endsWith(suffix));
    const targetCacheName = isLabAsset ? LABS_CACHE_NAME : CACHE_NAME;
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(targetCacheName).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        });
      })
    );
  }
});
