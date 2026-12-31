import { useEffect, useRef, useState } from 'react';
import { ASSET_LAB_OPTIONS } from '../navigation';
import type { MobileLabId } from '../storage';
import { IconChevronDown, IconFlask } from './Icons';

export function AssetLabMenu({ onSend }: { onSend: (id: MobileLabId) => void }) {
    const [open, setOpen] = useState(false);
    const wrap = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const dismiss = (event: PointerEvent) => {
            if (!wrap.current?.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener('pointerdown', dismiss);
        return () => document.removeEventListener('pointerdown', dismiss);
    }, [open]);

    return (
        <div className="m-lab-send-wrap" ref={wrap} onKeyDown={event => {
            if (event.key === 'Escape') {
                setOpen(false);
                wrap.current?.querySelector('button')?.focus();
            }
        }}>
            <button type="button" className="m-btn m-btn-sm m-btn-soft" aria-haspopup="menu"
                aria-expanded={open} onClick={() => setOpen(value => !value)}>
                <IconFlask size={16} />
                <span>用于仿真</span>
                <IconChevronDown size={13} />
            </button>
            {open && (
                <div className="m-lab-send-menu" role="menu" aria-label="用于仿真">
                    {ASSET_LAB_OPTIONS.map(({ id, label }) => (
                        <button key={id} type="button" role="menuitem" className="m-lab-send-item"
                            onClick={() => {
                                setOpen(false);
                                onSend(id);
                            }}>
                            {label}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
