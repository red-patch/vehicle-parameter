import { useState } from 'react';
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { Tooltip } from 'antd';
import { MODULES } from './navigation';

interface Props {
    activeTab: string;
    onNavigate: (key: string) => void;
}

/** 只记模块落点，跨页传参、搜索筛选等一次性动作不重播。 */
export function NavigationHistory({ activeTab, onNavigate }: Props) {
    const [history, setHistory] = useState({ tabs: [activeTab], cursor: 0, current: activeTab });
    const { tabs, cursor } = history;
    if (history.current !== activeTab) {
        if (tabs[cursor] === activeTab) {
            setHistory({ ...history, current: activeTab });
        } else {
            const next = [...tabs.slice(0, cursor + 1), activeTab].slice(-50);
            setHistory({ tabs: next, cursor: next.length - 1, current: activeTab });
        }
    }

    function step(delta: number, action: string) {
        const target = tabs[cursor + delta];
        const label = MODULES.find(item => item.key === target)?.label;
        const title = label ? action + label : delta < 0 ? '返回' : '前进';
        return (
            <Tooltip title={target ? title : null} placement="bottom">
                <button
                    type="button"
                    disabled={!target}
                    aria-label={title}
                    className="inline-flex items-center justify-center w-7 h-7 rounded-md text-2 enabled:hover:bg-surface-hover enabled:hover:text-1 disabled:opacity-30"
                    onClick={() => {
                        setHistory({ ...history, cursor: cursor + delta });
                        onNavigate(target);
                    }}
                >
                    {delta < 0 ? <LeftOutlined /> : <RightOutlined />}
                </button>
            </Tooltip>
        );
    }
    return (
        <div className="inline-flex shrink-0">
            {step(-1, '返回')}
            {step(1, '前进到')}
        </div>
    );
}
