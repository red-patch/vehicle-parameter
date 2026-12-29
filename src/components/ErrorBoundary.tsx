import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Result, Button } from 'antd';
import { formatErrorMessage } from '../utils/errorMessage';

interface Props {
    children?: ReactNode;
}

interface State {
    hasError: boolean;
    error?: Error;
}

const TRANSIENT_IMPORT_RE =
    /Importing a module script failed|Failed to fetch dynamically imported module|Outdated Optimize Dep|Loading chunk \d+ failed/i;
const RELOAD_GUARD_KEY = 'vpw:module-reload-ts';
const RELOAD_COOLDOWN_MS = 10_000;

class ErrorBoundary extends Component<Props, State> {
    public state: State = {
        hasError: false
    };

    public static getDerivedStateFromError(error: Error): State {
        return { hasError: true, error };
    }

    public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        console.error('Uncaught error:', error, errorInfo);
        if (typeof window !== 'undefined' && TRANSIENT_IMPORT_RE.test(error?.message || '')) {
            try {
                const last = Number(window.sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
                const now = Date.now();
                if (!last || now - last > RELOAD_COOLDOWN_MS) {
                    window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(now));
                    window.location.reload();
                }
            } catch {
                // sessionStorage 不可用时保留错误页兜底，避免循环刷新
            }
        }
    }

    public render() {
        if (this.state.hasError) {
            return (
                <div className="p-8 flex justify-center items-center h-screen">
                    <Result
                        status="500"
                        title="页面暂时无法正常显示"
                        subTitle={formatErrorMessage('发生意外错误', this.state.error, '请刷新页面重试')}
                        extra={<Button type="primary" onClick={() => window.location.reload()}>刷新页面</Button>}
                    />
                </div>
            );
        }

        return this.props.children;
    }
}

export default ErrorBoundary;
