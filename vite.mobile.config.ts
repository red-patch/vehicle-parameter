import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

/**
 * 移动端只读视图独立构建（设计：`docs/plans/2026-11-22-mobile-viewer-v2-design.md`）：
 * - 严格与桌面端解耦：零 antd / xlsx / three 依赖，首屏 gzip < 60 KB
 * - `base: './'` 确保相对路径天然兼容自建中继 `/c/<token>/` 前缀与根路径隧道
 * - 产物输出到 `src-tauri/mobile-dist/`，由 `src-tauri/build.rs` 编译期嵌入二进制
 */
export default defineConfig({
    root: path.resolve(__dirname, 'src/mobile'),
    base: './',
    plugins: [react()],
    build: {
        outDir: path.resolve(__dirname, 'src-tauri/mobile-dist'),
        emptyOutDir: true,
        target: 'es2020',
        sourcemap: false,
        cssCodeSplit: false,
    },
});
