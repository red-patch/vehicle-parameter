import { execSync } from 'node:child_process'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

function resolveGitShortCommit(): string {
  const envSha = (process.env.GITHUB_SHA || process.env.VPW_GIT_COMMIT || '').trim()
  if (envSha) return envSha.slice(0, 7)
  try {
    return execSync('git rev-parse --short=7 HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
      .slice(0, 7)
  } catch {
    return ''
  }
}

/**
 * `npm run dev:mock`（`vite --mode mock`）：在 <head> 最前注入 Tauri 模拟层，
 * 让没有 Tauri 运行时的浏览器也能打开完整界面（见 scripts/dev-mock/tauri-mock.js）。
 * 只作用于 dev server，且只在 mock 模式；`npm run dev` / `tauri dev` / 构建都不受影响。
 */
const tauriMock = (): Plugin => ({
  name: 'vpw-tauri-mock',
  apply: (_config, { command, mode }) => command === 'serve' && mode === 'mock',
  transformIndexHtml: () => [
    { tag: 'script', attrs: { src: '/scripts/dev-mock/tauri-mock.js' }, injectTo: 'head-prepend' },
  ],
})

function formatBuildStamp(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`
}

/**
 * 开发态实时构建号插件：
 * - 启动时生成 `MMDD-HHmm` 初始构建号并经 `/__vpw_dev_build_id` 提供最新值；
 * - 每当 `src/` 下非测试代码变动触发 HMR 时自动递增或刷新构建号并推送给前端。
 */
const devBuildStampPlugin = (initialBuildId: string): Plugin => {
  let latestBuildId = initialBuildId
  let lastMinuteKey = initialBuildId
  let revInMinute = 0

  return {
    name: 'vpw-desktop-dev-build-stamp',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__vpw_dev_build_id', (_req, res) => {
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store, max-age=0')
        res.end(JSON.stringify({ buildId: latestBuildId }))
      })
    },
    handleHotUpdate({ file, server }) {
      const normalized = file.replace(/\\/g, '/')
      if (!normalized.includes('/src/') || normalized.includes('/__tests__/')) return
      const stamp = formatBuildStamp()
      if (stamp === lastMinuteKey) {
        revInMinute += 1
        latestBuildId = `${stamp}.${revInMinute}`
      } else {
        lastMinuteKey = stamp
        revInMinute = 0
        latestBuildId = stamp
      }
      server.ws.send({
        type: 'custom',
        event: 'vpw:desktop-build-id',
        data: { buildId: latestBuildId },
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const initialBuildId = formatBuildStamp()
  return {
    cacheDir: mode === 'mock' ? 'node_modules/.vite-desktop-mock' : 'node_modules/.vite-desktop',
    define: {
      __APP_COMMIT__: JSON.stringify(resolveGitShortCommit()),
      __APP_BUILD_ID__: JSON.stringify(initialBuildId),
    },
    optimizeDeps: {
      include: [
        'three',
        '@react-three/fiber',
        '@react-three/drei',
        '@tauri-apps/plugin-dialog',
        '@tauri-apps/plugin-fs',
      ],
    },
    plugins: [react(), tauriMock(), devBuildStampPlugin(initialBuildId)],
    build: {
      reportCompressedSize: false,
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-antd': ['antd', '@ant-design/icons'],
            'vendor-xlsx': ['xlsx'],
          },
        },
      },
    },
  }
})
