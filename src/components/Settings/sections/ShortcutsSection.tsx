import React from 'react';
import { Empty } from 'antd';
import { WarningOutlined } from '@ant-design/icons';
import SearchInput from '../../common/SearchInput';
import {
    combosOf,
    formatCombos,
    SHORTCUT_SCOPES,
    SHORTCUTS,
    type ShortcutEntry,
} from '../../../constants/shortcuts';
import { conflictingIds, findShortcutConflicts, scopeLabel } from '../../../utils/shortcutConflicts';

/**
 * 快捷键 —— 全量总览 + 冲突检测（设计：docs/plans/2026-10-15-快捷键管理-design.md §4）。
 *
 * 全部从 `SHORTCUTS` 注册表渲染，**不手写任何一行按键**；冲突同样是实时算出来的
 * （`findShortcutConflicts`）。本页只展示与诊断，不提供改键。
 */
const ShortcutsSection: React.FC = () => {
    const [query, setQuery] = React.useState('');

    const conflicts = React.useMemo(() => findShortcutConflicts(SHORTCUTS), []);
    const conflictIds = React.useMemo(() => conflictingIds(conflicts), [conflicts]);

    const filtered = React.useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return SHORTCUTS;
        return SHORTCUTS.filter(e => {
            const hay = [e.description, formatCombos(e.combo), scopeLabel(e.scope), e.note ?? '']
                .join(' ')
                .toLowerCase();
            return hay.includes(q);
        });
    }, [query]);

    const byScope = React.useMemo(() => {
        return SHORTCUT_SCOPES
            .map(scope => ({ scope, entries: filtered.filter(e => e.scope === scope.key) }))
            .filter(group => group.entries.length > 0);
    }, [filtered]);

    const renderEntry = (entry: ShortcutEntry) => {
        const hasConflict = conflictIds.has(entry.id);
        return (
            <div
                key={entry.id}
                className="flex items-center justify-between gap-4 px-3.5 py-2.5 hover:bg-surface-hover transition-colors"
            >
                <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-body text-1">{entry.description}</span>
                        {hasConflict && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-caption font-medium bg-warning-weak text-warning-text">
                                冲突
                            </span>
                        )}
                    </div>
                    {entry.note && <div className="text-caption text-3 mt-0.5">{entry.note}</div>}
                </div>
                <div className="flex-none flex items-center gap-1">
                    {combosOf(entry).map(combo => (
                        <kbd key={combo} className="vp-kbd">
                            {formatCombos(combo)}
                        </kbd>
                    ))}
                </div>
            </div>
        );
    };

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
                <SearchInput
                    value={query}
                    onChange={setQuery}
                    placeholder="搜索快捷键或功能"
                    width="lg"
                />
                <span className="text-caption text-3 tabular-nums">
                    {query.trim()
                        ? `匹配 ${filtered.length} / ${SHORTCUTS.length} 项`
                        : `共 ${SHORTCUTS.length} 项`}
                </span>
            </div>

            {conflicts.length > 0 && (
                <div className="rounded-lg border border-warning bg-warning-weak px-3.5 py-2.5 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-aux font-medium text-warning-text">
                        <WarningOutlined />
                        <span>检测到 {conflicts.length} 组按键冲突</span>
                    </div>
                    <ul className="m-0 pl-4 list-disc space-y-1 text-caption text-2">
                        {conflicts.map(c => (
                            <li key={c.combo}>
                                <kbd className="vp-kbd mr-1.5">{formatCombos(c.combo)}</kbd>
                                被 {c.scopes.map(scopeLabel).join(' 与 ')} 同时占用
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {byScope.length === 0 ? (
                <div className="rounded-lg border border-default surface-container py-8">
                    <Empty description="没有匹配的快捷键" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                </div>
            ) : (
                <div className="space-y-3">
                    {byScope.map(({ scope, entries }) => (
                        <section
                            key={scope.key}
                            className="rounded-lg border border-default surface-container overflow-hidden"
                        >
                            <div className="px-3.5 py-2 border-b border-default surface-inset flex items-center justify-between gap-2">
                                <span className="text-aux font-medium text-2">{scope.label}</span>
                                <span className="text-caption text-3 tabular-nums">{entries.length}</span>
                            </div>
                            <div className="divide-y divide-[var(--border-default)]">
                                {entries.map(renderEntry)}
                            </div>
                        </section>
                    ))}
                </div>
            )}
        </div>
    );
};

export default ShortcutsSection;
