import { useState } from 'react';
import type { MobileAssetParam } from '../types';
import { IconChevronDown, IconCopy } from './Icons';

interface Props {
    groups: [string, { param: MobileAssetParam; val: string }[]][];
    onCopy: (name: string, value: string) => void;
}

export function VehicleGroups({ groups, onCopy }: Props) {
    const [selected, setSelected] = useState('');
    const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
    const active = groups.some(([name]) => name === selected) ? selected : '';
    const visible = active ? groups.filter(([name]) => name === active) : groups;

    return (
        <>
            {groups.length > 1 && (
                <nav className="m-vehicle-groups" aria-label="参数分组">
                    {['', ...groups.map(([name]) => name)].map(name => (
                        <button key={name} type="button" aria-pressed={active === name}
                            onClick={event => {
                                setSelected(name);
                                setCollapsed(prev => ({ ...prev, [name]: false }));
                                const button = event.currentTarget;
                                const rail = button.parentElement;
                                if (rail) rail.scrollLeft = name ? button.offsetLeft - rail.clientWidth / 2 + button.offsetWidth / 2 : 0;
                                const content = event.currentTarget.closest('.m-vehicle-content');
                                if (content) content.scrollTop = 0;
                            }}>
                            {name || '全部'}
                        </button>
                    ))}
                    <span className="m-copy-note"><IconCopy size={14} />点按数值复制</span>
                </nav>
            )}
            {visible.map(([group, items]) => (
                <section key={group} className="m-group-box">
                    <button type="button" className="m-group-header" aria-expanded={!collapsed[group]}
                        onClick={() => setCollapsed(prev => ({ ...prev, [group]: !prev[group] }))}>
                        <span>{group}</span>
                        <span className="m-actions-row">
                            <span className="m-subtitle">{items.length} 项</span>
                            <span className={`m-group-chevron ${collapsed[group] ? 'm-group-chevron-closed' : ''}`}>
                                <IconChevronDown size={15} />
                            </span>
                        </span>
                    </button>
                    {!collapsed[group] && (
                        <div className="m-vehicle-fields">
                            {items.map(({ param, val }, idx) => (
                                <button key={param.id || `${param.name}-${idx}`} type="button"
                                    className="m-param-row" disabled={!val} onClick={() => onCopy(param.name, val)}>
                                    <span className="m-param-name">{param.name}</span>
                                    <span className="m-param-val-wrap">
                                        <span className={`m-param-val ${val ? '' : 'm-param-empty'}`}>{val || '—'}</span>
                                        {val && <span className="m-param-copy-hint"><IconCopy size={13} /></span>}
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                </section>
            ))}
        </>
    );
}
