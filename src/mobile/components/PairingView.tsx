import React, { useEffect, useRef, useState } from 'react';
import { guessDeviceName, MobileApiError, pairDevice } from '../api';

interface PairingViewProps {
    initialCode: string | null;
    reasonMessage?: string | null;
    onPaired: () => void;
    onBack?: () => void;
}

const PairingView: React.FC<PairingViewProps> = ({ initialCode, reasonMessage, onPaired, onBack }) => {
    const [code, setCode] = useState(initialCode ?? '');
    const [deviceName, setDeviceName] = useState(() => guessDeviceName());
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(reasonMessage ?? null);
    const autoTriedRef = useRef(false);

    const submitPair = async (targetCode: string, targetName: string) => {
        const cleaned = targetCode.trim().toUpperCase();
        if (!cleaned) {
            setError('请输入桌面端显示的 8 位配对码');
            return;
        }
        setBusy(true);
        setError(null);
        try {
            await pairDevice(cleaned, targetName);
            // 清洗地址栏 `?pair=` 参数，避免被截图/转发或刷新重复提交
            if (typeof window !== 'undefined' && window.location.search.includes('pair=')) {
                const url = new URL(window.location.href);
                url.searchParams.delete('pair');
                window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
            }
            onPaired();
        } catch (err) {
            if (err instanceof MobileApiError) {
                setError(err.message);
            } else {
                setError('配对失败，请确认桌面端处于运行中且配对码未过期');
            }
        } finally {
            setBusy(false);
        }
    };

    useEffect(() => {
        if (initialCode && !autoTriedRef.current) {
            autoTriedRef.current = true;
            void submitPair(initialCode, guessDeviceName());
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialCode]);

    return (
        <div className="m-app-no-tab">
            <div className="m-center-screen">
                <form
                    className="m-auth-card"
                    onSubmit={(e) => {
                        e.preventDefault();
                        void submitPair(code, deviceName);
                    }}
                >
                    <img src="./icon.svg" width="44" height="44" alt="VPW" />
                    <div>
                        <h1 className="m-title">配对整车产品工作台</h1>
                        <p className="m-subtitle" style={{ marginTop: 6 }}>
                            只读查阅电脑上的车型参数资产。请在桌面端打开「设置 → 手机查看」获取 8 位一次性配对码。
                        </p>
                    </div>

                    <div>
                        <label className="m-subtitle" htmlFor="vpw-pair-code">
                            一次性配对码（10 分钟有效）
                        </label>
                        <input
                            id="vpw-pair-code"
                            className="m-input m-code-input"
                            style={{ marginTop: 6 }}
                            placeholder="例如 ABCD1234"
                            autoComplete="one-time-code"
                            value={code}
                            disabled={busy}
                            onChange={(e) => setCode(e.target.value.toUpperCase())}
                        />
                    </div>

                    <div>
                        <label className="m-subtitle" htmlFor="vpw-device-name">
                            本机备注名（便于在桌面端识别与撤销）
                        </label>
                        <input
                            id="vpw-device-name"
                            className="m-input"
                            style={{ marginTop: 6 }}
                            placeholder="例如 我的 iPhone"
                            maxLength={40}
                            value={deviceName}
                            disabled={busy}
                            onChange={(e) => setDeviceName(e.target.value)}
                        />
                    </div>

                    {error && <div className="m-error-box">{error}</div>}

                    <button type="submit" className="m-btn m-btn-primary m-btn-block" disabled={busy}>
                        {busy ? '正在验证并绑定设备…' : '完成配对'}
                    </button>

                    {onBack && (
                        <button type="button" className="m-btn m-btn-soft m-btn-block" disabled={busy} onClick={onBack}>
                            暂不配对，先用离线调研与工具
                        </button>
                    )}

                    <div className="m-subtitle" style={{ textAlign: 'center' }}>
                        一次配对长期有效 · 仅支持只读浏览 · 随时可在桌面端撤销
                    </div>
                </form>
            </div>
        </div>
    );
};

export default PairingView;
