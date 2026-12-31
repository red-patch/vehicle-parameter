import React from 'react';
import ReactDOM from 'react-dom/client';
import './mobile.css';
import './workspace.css';
import './components/assetReading.css';
import App from './App';

if (typeof window !== 'undefined') {
    (window as { __VPW_MOBILE_MODE__?: boolean }).__VPW_MOBILE_MODE__ = true;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>,
);

// 注册轻量 App Shell Service Worker（仅缓存静态外壳，绝不缓存 /api/*）
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).catch(() => {
            // 非安全上下文或内嵌 WebView 不支持时静默忽略
        });
    });
}
