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

export default defineConfig({
  define: {
    __APP_COMMIT__: JSON.stringify(resolveGitShortCommit()),
  },
  plugins: [react(), tauriMock()],
  build: {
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
})
