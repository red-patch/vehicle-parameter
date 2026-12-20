/**
 * 精工曜蓝 Pro（v5）· Tailwind v3 配置
 * 单一真源：src/design-tokens/ → scripts/build-tokens.mjs → src/styles/tailwind.tokens.generated.mjs
 */
import v5Tokens from './src/styles/tailwind.tokens.generated.mjs';
import containerQueries from '@tailwindcss/container-queries';

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['selector', ':is(.dark, [data-theme="dark"])'],
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        ...v5Tokens.colors,
      },
      ...v5Tokens.theme,
    },
  },
  // 该包导出的是 { handler, config } 插件对象，直接传数组（不要调用）
  plugins: [containerQueries],
};
