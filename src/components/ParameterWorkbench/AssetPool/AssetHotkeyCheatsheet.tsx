import React from 'react';
import { Modal } from 'antd';
import { SHORTCUTS, formatCombos, formatShortcut } from '../../../constants/shortcuts';

/**
 * 快捷键速查弹层（⌘/）。从 shortcuts.ts 单一事实源读取资产池快捷键，避免两处漂移。
 */
export interface AssetHotkeyCheatsheetProps {
    open: boolean;
    onClose: () => void;
}

const POOL_SHORTCUTS = SHORTCUTS.filter(entry => entry.scope === 'assetPool');

const AssetHotkeyCheatsheet: React.FC<AssetHotkeyCheatsheetProps> = ({ open, onClose }) => (
    <Modal title="快捷键" open={open} onCancel={onClose} footer={null} width={440} centered destroyOnHidden>
        <div className="space-y-3 pt-1">
            <div className="rounded-lg border border-default surface-container overflow-hidden divide-y divide-[var(--border-default)]">
                {POOL_SHORTCUTS.map(entry => (
                    <div
                        key={entry.id}
                        className="flex items-center justify-between gap-4 px-3.5 py-2 hover:bg-surface-hover transition-colors"
                    >
                        <div className="min-w-0">
                            <div className="text-body text-1">{entry.description}</div>
                            {entry.note && <div className="text-caption text-3 mt-0.5">{entry.note}</div>}
                        </div>
                        <kbd className="vp-kbd shrink-0">
                            {formatCombos(entry.combo)}
                        </kbd>
                    </div>
                ))}
            </div>
            <div className="flex items-center justify-between text-caption text-3 px-0.5">
                <span>以上仅列出车型资产池快捷键</span>
                <span className="inline-flex items-center gap-1">
                    按 <kbd className="vp-kbd">{formatShortcut('mod+,')}</kbd> 查看全应用快捷键
                </span>
            </div>
        </div>
    </Modal>
);

export default AssetHotkeyCheatsheet;
