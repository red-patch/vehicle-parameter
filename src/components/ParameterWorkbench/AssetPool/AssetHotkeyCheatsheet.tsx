import React from 'react';
import { Modal } from 'antd';
import { SHORTCUTS, formatCombos } from '../../../constants/shortcuts';

/**
 * 快捷键速查弹层（⌘/）。从 shortcuts.ts 单一事实源读取资产池快捷键，避免两处漂移。
 */
export interface AssetHotkeyCheatsheetProps {
    open: boolean;
    onClose: () => void;
}

const POOL_SHORTCUTS = SHORTCUTS.filter(entry => entry.scope === 'assetPool');

const AssetHotkeyCheatsheet: React.FC<AssetHotkeyCheatsheetProps> = ({ open, onClose }) => (
    <Modal title="快捷键" open={open} onCancel={onClose} footer={null} width={420} destroyOnHidden>
        <div className="space-y-1.5 py-1">
            {POOL_SHORTCUTS.map(entry => (
                <div key={entry.id} className="flex items-center justify-between gap-4 text-body">
                    <span className="text-2">{entry.description}</span>
                    <kbd className="px-2 py-0.5 rounded surface-inset border border-default text-caption text-1 tabular-nums whitespace-nowrap">
                        {formatCombos(entry.combo)}
                    </kbd>
                </div>
            ))}
        </div>
    </Modal>
);

export default AssetHotkeyCheatsheet;
