import React from 'react';
import ReactDOM from 'react-dom/client';
import './mobile.css';
import App from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App />
    </React.StrictMode>,
);

// 注册轻量 App Shell Service Worker（仅缓存静态外壳，绝不缓存 /api/*）
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
            // 非安全上下文或内嵌 WebView 不支持时静默忽略
        });
    });
}
