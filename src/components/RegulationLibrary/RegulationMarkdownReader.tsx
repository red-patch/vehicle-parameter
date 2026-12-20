import React from 'react';
import { Alert, Button, Empty, InputNumber, Space, Spin, Tag, Tooltip, Typography } from 'antd';
import {
    DownOutlined,
    FilePdfOutlined,
    LeftOutlined,
    ReloadOutlined,
    RightOutlined,
    SyncOutlined,
    UpOutlined,
} from '@ant-design/icons';
import { formatErrorMessage } from '../../utils/errorMessage';
import { readRegulationParsedPages } from '../../utils/regulationIO';
import {
    toAsciiLower,
    type MatchedPageHit,
    type ParsedPage,
    type ParseStateItem,
    type RegulationRecord,
} from '../../utils/regulationTypes';

const { Text } = Typography;

/** 每次同时挂载的滑动窗口最大页数（v4 §8 验收口径：同时最多挂载 5 页） */
const MAX_WINDOW_PAGES = 5;

interface Props {
    rootPath: string;
    record: RegulationRecord;
    parseState?: ParseStateItem | null;
    searchTokens: string[];
    matchedPages?: MatchedPageHit[];
    initialPage?: number | null;
    onOpenFile: (record: RegulationRecord) => void;
    onRequestParse: (record: RegulationRecord, forceReparse: boolean) => void;
}

// ==================== 文本节点级 <mark> 高亮（绝不修改 Markdown 源码） ====================

function highlightTextSegments(
    text: string,
    lowerTokens: string[],
    keyPrefix: string,
): React.ReactNode {
    if (!text || lowerTokens.length === 0) return text;
    const lowered = toAsciiLower(text);
    const spans: Array<[number, number]> = [];
    for (const token of lowerTokens) {
        if (!token) continue;
        let idx = lowered.indexOf(token);
        while (idx !== -1) {
            spans.push([idx, idx + token.length]);
            idx = lowered.indexOf(token, idx + token.length);
        }
    }
    if (spans.length === 0) return text;

    spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged: Array<[number, number]> = [];
    for (const [s, e] of spans) {
        const last = merged[merged.length - 1];
        if (last && s <= last[1]) {
            if (e > last[1]) last[1] = e;
        } else {
            merged.push([s, e]);
        }
    }

    const parts: React.ReactNode[] = [];
    let cursor = 0;
    merged.forEach(([s, e], i) => {
        if (s > cursor) parts.push(text.slice(cursor, s));
        parts.push(
            <mark
                key={`${keyPrefix}-m-${i}`}
                className="vp-reg-mark rounded-sm px-0.5 bg-brand-weak text-brand font-medium"
            >
                {text.slice(s, e)}
            </mark>,
        );
        cursor = e;
    });
    if (cursor < text.length) parts.push(text.slice(cursor));
    return parts;
}

// ==================== 白名单安全 HTML 表格解析（零 dangerouslySetInnerHTML） ====================

function renderSafeHtmlNode(
    node: ChildNode,
    lowerTokens: string[],
    key: string,
): React.ReactNode {
    if (node.nodeType === Node.TEXT_NODE) {
        return highlightTextSegments(node.textContent ?? '', lowerTokens, key);
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null;

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    // 显式拦截危险标签
    if (tag === 'script' || tag === 'style' || tag === 'iframe' || tag === 'object' || tag === 'embed' || tag === 'svg') {
        return null;
    }

    const children = Array.from(el.childNodes).map((child, idx) =>
        renderSafeHtmlNode(child, lowerTokens, `${key}-${idx}`),
    );

    const parseSpanAttr = (name: string): number | undefined => {
        const raw = el.getAttribute(name);
        if (!raw) return undefined;
        const n = Number.parseInt(raw, 10);
        return Number.isFinite(n) && n > 1 && n <= 100 ? n : undefined;
    };

    switch (tag) {
        case 'table':
            return (
                <div key={key} className="my-2 overflow-x-auto">
                    <table className="w-full border-collapse border border-default text-aux">
                        {children}
                    </table>
                </div>
            );
        case 'thead':
            return <thead key={key} className="surface-inset">{children}</thead>;
        case 'tbody':
            return <tbody key={key}>{children}</tbody>;
        case 'tfoot':
            return <tfoot key={key}>{children}</tfoot>;
        case 'caption':
            return <caption key={key} className="text-caption text-3 pb-1 text-left">{children}</caption>;
        case 'tr':
            return <tr key={key} className="border-b border-default">{children}</tr>;
        case 'th':
            return (
                <th
                    key={key}
                    rowSpan={parseSpanAttr('rowspan')}
                    colSpan={parseSpanAttr('colspan')}
                    className="border border-default px-2 py-1 text-left font-medium text-1 align-top"
                >
                    {children}
                </th>
            );
        case 'td':
            return (
                <td
                    key={key}
                    rowSpan={parseSpanAttr('rowspan')}
                    colSpan={parseSpanAttr('colspan')}
                    className="border border-default px-2 py-1 text-2 align-top"
                >
                    {children}
                </td>
            );
        case 'br':
            return <br key={key} />;
        case 'strong':
        case 'b':
            return <strong key={key} className="font-semibold text-1">{children}</strong>;
        case 'em':
        case 'i':
            return <em key={key}>{children}</em>;
        case 'sup':
            return <sup key={key}>{children}</sup>;
        case 'sub':
            return <sub key={key}>{children}</sub>;
        case 'code':
            return <code key={key} className="px-1 py-0.5 rounded surface-inset font-mono text-caption">{children}</code>;
        case 'p':
            return <p key={key} className="my-1">{children}</p>;
        default:
            // 其他未在白名单内的标签（含 <a>、<img> 等）一律剥离标签只保留安全纯文本子节点
            return <React.Fragment key={key}>{children}</React.Fragment>;
    }
}

function renderSafeHtmlTableBlock(
    html: string,
    lowerTokens: string[],
    key: string,
): React.ReactNode {
    if (typeof DOMParser === 'undefined') {
        return <pre key={key} className="text-caption text-2 whitespace-pre-wrap">{html}</pre>;
    }
    try {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const nodes = Array.from(doc.body.childNodes).map((node, idx) =>
            renderSafeHtmlNode(node, lowerTokens, `${key}-h-${idx}`),
        );
        return <React.Fragment key={key}>{nodes}</React.Fragment>;
    } catch {
        return <p key={key} className="my-1 text-2">{highlightTextSegments(html, lowerTokens, key)}</p>;
    }
}

// ==================== 白名单行内与块级 Markdown 渲染 ====================

function renderInlineMarkdown(
    line: string,
    lowerTokens: string[],
    keyPrefix: string,
): React.ReactNode {
    // 顺序解析行内 code、bold、italic 与 link（link 剥离跳转只保留文本）
    const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\[([^\]]+)\]\([^)]+\))/g;
    const result: React.ReactNode[] = [];
    let lastIdx = 0;
    let match: RegExpExecArray | null;
    let segIdx = 0;

    while ((match = tokenRe.exec(line)) !== null) {
        if (match.index > lastIdx) {
            result.push(
                <React.Fragment key={`${keyPrefix}-t-${segIdx++}`}>
                    {highlightTextSegments(line.slice(lastIdx, match.index), lowerTokens, `${keyPrefix}-ht-${segIdx}`)}
                </React.Fragment>,
            );
        }
        const raw = match[0];
        if (raw.startsWith('`') && raw.endsWith('`')) {
            result.push(
                <code
                    key={`${keyPrefix}-c-${segIdx++}`}
                    className="px-1 py-0.5 rounded surface-inset font-mono text-caption text-1"
                >
                    {highlightTextSegments(raw.slice(1, -1), lowerTokens, `${keyPrefix}-hc-${segIdx}`)}
                </code>,
            );
        } else if (raw.startsWith('**') && raw.endsWith('**')) {
            result.push(
                <strong key={`${keyPrefix}-b-${segIdx++}`} className="font-semibold text-1">
                    {highlightTextSegments(raw.slice(2, -2), lowerTokens, `${keyPrefix}-hb-${segIdx}`)}
                </strong>,
            );
        } else if (raw.startsWith('*') && raw.endsWith('*')) {
            result.push(
                <em key={`${keyPrefix}-i-${segIdx++}`}>
                    {highlightTextSegments(raw.slice(1, -1), lowerTokens, `${keyPrefix}-hi-${segIdx}`)}
                </em>,
            );
        } else if (match[2] !== undefined) {
            // 链接不渲染可点击外链，仅显示安全文本
            result.push(
                <span key={`${keyPrefix}-l-${segIdx++}`} className="underline decoration-dotted">
                    {highlightTextSegments(match[2], lowerTokens, `${keyPrefix}-hl-${segIdx}`)}
                </span>,
            );
        }
        lastIdx = match.index + raw.length;
    }

    if (lastIdx < line.length) {
        result.push(
            <React.Fragment key={`${keyPrefix}-end`}>
                {highlightTextSegments(line.slice(lastIdx), lowerTokens, `${keyPrefix}-hend`)}
            </React.Fragment>,
        );
    }
    return result;
}

function isMarkdownTableSeparator(line: string): boolean {
    const trimmed = line.trim();
    if (!trimmed.includes('-')) return false;
    const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
    const cells = stripped.split('|').map(c => c.trim());
    return cells.length >= 2 && cells.every(c => /^:?-{2,}:?$/.test(c));
}

function splitMarkdownTableRow(line: string): string[] {
    return line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map(c => c.trim());
}

const SanitizedMarkdownBody: React.FC<{
    markdown: string;
    lowerTokens: string[];
    pageKey: string;
}> = React.memo(({ markdown, lowerTokens, pageKey }) => {
    const blocks = React.useMemo(() => {
        const lines = markdown.replace(/\r\n/g, '\n').split('\n');
        const elements: React.ReactNode[] = [];
        let i = 0;

        while (i < lines.length) {
            const line = lines[i];
            const trimmed = line.trim();

            if (!trimmed) {
                i += 1;
                continue;
            }

            // 1. HTML <table> 块（跨行收集直至 </table>）
            if (/^<table\b/i.test(trimmed)) {
                const buf: string[] = [line];
                if (!/<\/table>/i.test(line)) {
                    i += 1;
                    while (i < lines.length) {
                        buf.push(lines[i]);
                        if (/<\/table>/i.test(lines[i])) break;
                        i += 1;
                    }
                }
                elements.push(
                    renderSafeHtmlTableBlock(buf.join('\n'), lowerTokens, `${pageKey}-tbl-${i}`),
                );
                i += 1;
                continue;
            }

            // 2. 围栏代码块
            if (trimmed.startsWith('```')) {
                const codeLines: string[] = [];
                i += 1;
                while (i < lines.length && !lines[i].trim().startsWith('```')) {
                    codeLines.push(lines[i]);
                    i += 1;
                }
                elements.push(
                    <pre
                        key={`${pageKey}-pre-${i}`}
                        className="my-2 p-2.5 rounded-md border border-default surface-inset font-mono text-caption text-2 overflow-x-auto whitespace-pre-wrap"
                    >
                        {highlightTextSegments(codeLines.join('\n'), lowerTokens, `${pageKey}-code-${i}`)}
                    </pre>,
                );
                i += 1;
                continue;
            }

            // 3. 标题 H1–H4
            const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
            if (headingMatch) {
                const level = headingMatch[1].length;
                const content = renderInlineMarkdown(headingMatch[2], lowerTokens, `${pageKey}-h-${i}`);
                const cls =
                    level === 1
                        ? 'text-section font-semibold text-1 mt-3 mb-1.5'
                        : level === 2
                            ? 'text-body font-semibold text-1 mt-2.5 mb-1'
                            : 'text-aux font-semibold text-1 mt-2 mb-1';
                elements.push(
                    <div key={`${pageKey}-hd-${i}`} className={cls}>
                        {content}
                    </div>,
                );
                i += 1;
                continue;
            }

            // 4. Markdown 表格
            if (
                line.includes('|') &&
                i + 1 < lines.length &&
                isMarkdownTableSeparator(lines[i + 1])
            ) {
                const headerCells = splitMarkdownTableRow(line);
                const bodyRows: string[][] = [];
                i += 2;
                while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
                    bodyRows.push(splitMarkdownTableRow(lines[i]));
                    i += 1;
                }
                elements.push(
                    <div key={`${pageKey}-mdtbl-${i}`} className="my-2 overflow-x-auto">
                        <table className="w-full border-collapse border border-default text-aux">
                            <thead className="surface-inset">
                                <tr className="border-b border-default">
                                    {headerCells.map((cell, ci) => (
                                        <th
                                            key={ci}
                                            className="border border-default px-2 py-1 text-left font-medium text-1"
                                        >
                                            {renderInlineMarkdown(cell, lowerTokens, `${pageKey}-th-${i}-${ci}`)}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {bodyRows.map((row, ri) => (
                                    <tr key={ri} className="border-b border-default">
                                        {row.map((cell, ci) => (
                                            <td
                                                key={ci}
                                                className="border border-default px-2 py-1 text-2 align-top"
                                            >
                                                {renderInlineMarkdown(cell, lowerTokens, `${pageKey}-td-${i}-${ri}-${ci}`)}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>,
                );
                continue;
            }

            // 5. 引用块
            if (trimmed.startsWith('>')) {
                const quoteLines: string[] = [];
                while (i < lines.length && lines[i].trim().startsWith('>')) {
                    quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
                    i += 1;
                }
                elements.push(
                    <blockquote
                        key={`${pageKey}-q-${i}`}
                        className="my-2 pl-3 border-l-2 border-brand text-aux text-2 space-y-1"
                    >
                        {quoteLines.map((ql, qi) => (
                            <div key={qi}>{renderInlineMarkdown(ql, lowerTokens, `${pageKey}-ql-${i}-${qi}`)}</div>
                        ))}
                    </blockquote>,
                );
                continue;
            }

            // 6. 无序/有序列表
            if (/^([-*+]|\d+\.)\s+/.test(trimmed)) {
                const ordered = /^\d+\.\s+/.test(trimmed);
                const items: string[] = [];
                while (
                    i < lines.length &&
                    (ordered
                        ? /^\d+\.\s+/.test(lines[i].trim())
                        : /^[-*+]\s+/.test(lines[i].trim()))
                ) {
                    items.push(lines[i].trim().replace(/^([-*+]|\d+\.)\s+/, ''));
                    i += 1;
                }
                const ListTag = ordered ? 'ol' : 'ul';
                elements.push(
                    <ListTag
                        key={`${pageKey}-list-${i}`}
                        className={`my-1.5 pl-5 space-y-1 text-body text-2 ${ordered ? 'list-decimal' : 'list-disc'}`}
                    >
                        {items.map((item, idx) => (
                            <li key={idx}>
                                {renderInlineMarkdown(item, lowerTokens, `${pageKey}-li-${i}-${idx}`)}
                            </li>
                        ))}
                    </ListTag>,
                );
                continue;
            }

            // 7. 普通段落（合并连续非空普通行）
            const paraLines: string[] = [trimmed];
            i += 1;
            while (
                i < lines.length &&
                lines[i].trim() !== '' &&
                !/^(#{1,4}\s|```|>|<table\b|[-*+]\s|\d+\.\s)/i.test(lines[i].trim())
            ) {
                if (lines[i].includes('|') && i + 1 < lines.length && isMarkdownTableSeparator(lines[i + 1])) {
                    break;
                }
                paraLines.push(lines[i].trim());
                i += 1;
            }
            elements.push(
                <p key={`${pageKey}-p-${i}`} className="my-1.5 text-body text-2 leading-relaxed break-words">
                    {renderInlineMarkdown(paraLines.join(' '), lowerTokens, `${pageKey}-pt-${i}`)}
                </p>,
            );
        }

        return elements;
    }, [markdown, lowerTokens, pageKey]);

    return <div className="space-y-1">{blocks}</div>;
});

SanitizedMarkdownBody.displayName = 'SanitizedMarkdownBody';

// ==================== 主阅读器组件 ====================

const RegulationMarkdownReader: React.FC<Props> = ({
    rootPath,
    record,
    parseState,
    searchTokens,
    matchedPages = [],
    initialPage,
    onOpenFile,
    onRequestParse,
}) => {
    const sha256 = record.contentSha256 ?? '';
    const pageCount = parseState?.pageCount ?? 0;
    const isParsed = parseState?.status === 'parsed' && pageCount > 0 && Boolean(sha256);

    const lowerTokens = React.useMemo(
        () => searchTokens.map(t => toAsciiLower(t.trim())).filter(Boolean),
        [searchTokens],
    );

    const [windowStart, setWindowStart] = React.useState(1);
    const [jumpInput, setJumpInput] = React.useState<number>(1);
    const [pagesCache, setPagesCache] = React.useState<Record<number, ParsedPage>>({});
    const [loadingPages, setLoadingPages] = React.useState(false);
    const [loadError, setLoadError] = React.useState<string | null>(null);

    // 二段式跨页命中导航状态
    const [activeMatchedIdx, setActiveMatchedIdx] = React.useState(0);
    const [pendingScrollTarget, setPendingScrollTarget] = React.useState<{
        pageNum: number;
        markIndex: number;
    } | null>(null);

    const containerRef = React.useRef<HTMLDivElement>(null);

    // 切换文档时重置缓存与页码
    React.useEffect(() => {
        setPagesCache({});
        setLoadError(null);
        const start = initialPage && initialPage >= 1
            ? Math.max(1, Math.min(pageCount || initialPage, initialPage))
            : matchedPages[0]?.pageNum ?? 1;
        setWindowStart(start);
        setJumpInput(start);
        setActiveMatchedIdx(
            matchedPages.findIndex(m => m.pageNum === start) >= 0
                ? matchedPages.findIndex(m => m.pageNum === start)
                : 0,
        );
        if (initialPage && initialPage >= 1) {
            setPendingScrollTarget({ pageNum: start, markIndex: 0 });
        } else {
            setPendingScrollTarget(null);
        }
    }, [sha256, initialPage, pageCount, matchedPages]);

    const windowEnd = pageCount > 0 ? Math.min(pageCount, windowStart + MAX_WINDOW_PAGES - 1) : 0;

    // 按当前 5 页窗口按需拉取缺失页
    React.useEffect(() => {
        if (!isParsed || !rootPath || !sha256 || windowEnd < windowStart) return;
        let needFetch = false;
        for (let p = windowStart; p <= windowEnd; p += 1) {
            if (!pagesCache[p]) {
                needFetch = true;
                break;
            }
        }
        if (!needFetch) return;

        let cancelled = false;
        setLoadingPages(true);
        setLoadError(null);
        void readRegulationParsedPages(rootPath, sha256, windowStart, windowEnd)
            .then(res => {
                if (cancelled) return;
                setPagesCache(prev => {
                    const next = { ...prev };
                    for (const page of res.pages) {
                        next[page.pageNum] = page;
                    }
                    return next;
                });
            })
            .catch(e => {
                if (!cancelled) {
                    setLoadError(formatErrorMessage('读取解析正文失败', e));
                }
            })
            .finally(() => {
                if (!cancelled) setLoadingPages(false);
            });

        return () => {
            cancelled = true;
        };
    }, [isParsed, rootPath, sha256, windowStart, windowEnd, pagesCache]);

    // 二段式滚动定位：目标页挂载后查询实际 DOM <mark>，无 <mark> 时退化滚动至页顶
    React.useEffect(() => {
        if (!pendingScrollTarget || loadingPages) return;
        const { pageNum, markIndex } = pendingScrollTarget;
        if (!pagesCache[pageNum]) return;

        const rootEl = containerRef.current;
        if (!rootEl) return;

        const pageEl = rootEl.querySelector<HTMLElement>(`[data-page-num="${pageNum}"]`);
        if (!pageEl) return;

        // 清除旧激活高亮态
        rootEl.querySelectorAll('mark.vp-reg-mark-active').forEach(el => {
            el.classList.remove('vp-reg-mark-active', 'ring-2', 'ring-[var(--brand)]');
        });

        const marks = pageEl.querySelectorAll<HTMLElement>('mark.vp-reg-mark');
        if (marks.length > 0) {
            const safeIdx = Math.max(0, Math.min(marks.length - 1, markIndex));
            const targetMark = marks[safeIdx];
            targetMark.classList.add('vp-reg-mark-active', 'ring-2', 'ring-[var(--brand)]');
            targetMark.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
            // 未找到实际 <mark>（例如跨标记边界命中）时安全退化到页顶
            pageEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        setPendingScrollTarget(null);
    }, [pendingScrollTarget, loadingPages, pagesCache]);

    const jumpToPage = React.useCallback(
        (targetPage: number, markIndex = 0) => {
            if (pageCount <= 0) return;
            const clamped = Math.max(1, Math.min(pageCount, targetPage));
            // 若目标页不在当前 5 页窗口内，移动窗口起点
            if (clamped < windowStart || clamped > windowEnd) {
                const nextStart = Math.max(1, Math.min(pageCount, clamped));
                setWindowStart(nextStart);
            }
            setJumpInput(clamped);
            setPendingScrollTarget({ pageNum: clamped, markIndex });
        },
        [pageCount, windowStart, windowEnd],
    );

    const handleStepMatchedPage = (delta: 1 | -1) => {
        if (matchedPages.length === 0) return;
        const nextIdx = (activeMatchedIdx + delta + matchedPages.length) % matchedPages.length;
        setActiveMatchedIdx(nextIdx);
        jumpToPage(matchedPages[nextIdx].pageNum, 0);
    };

    // 非已解析态展示明确引导
    if (!isParsed) {
        const status = parseState?.status ?? (record.notDownloaded ? 'dataless' : 'unparsed');
        const hasAccessibleFile = Boolean(record.fileName && !record.fileMissing && !record.notDownloaded);

        return (
            <div className="py-8 space-y-4">
                {status === 'failed' && parseState?.errorMessage && (
                    <Alert
                        type="error"
                        showIcon
                        message="上次解析失败"
                        description={parseState.errorMessage}
                    />
                )}
                <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={
                        <div className="space-y-1">
                            <div className="text-body text-1">
                                {status === 'running'
                                    ? '正在解析正文，完成后将自动刷新…'
                                    : status === 'pending'
                                        ? '已加入后台解析队列，等待处理…'
                                        : status === 'dataless'
                                            ? '原件或解析缓存在云端尚未下载到本机，下载后即可查看'
                                            : status === 'corrupt'
                                                ? '解析缓存已损坏，请重新解析'
                                                : record.skipOcr
                                                    ? '该法规已标记为「跳过正文解析」'
                                                    : !record.fileName
                                                        ? '该记录未关联 PDF 原件，无法解析正文'
                                                        : '该法规尚未解析正文'}
                            </div>
                            <div className="text-aux text-3">
                                解析后支持全文关键词检索、命中文段定位与页内 Markdown 阅读。
                            </div>
                        </div>
                    }
                >
                    <Space size={8}>
                        {hasAccessibleFile && status !== 'running' && status !== 'pending' && (
                            <Button
                                type="primary"
                                icon={<SyncOutlined />}
                                onClick={() => onRequestParse(record, status === 'failed')}
                            >
                                {status === 'failed' ? '重试解析' : '立即解析'}
                            </Button>
                        )}
                        {hasAccessibleFile && (
                            <Button icon={<FilePdfOutlined />} onClick={() => onOpenFile(record)}>
                                打开 PDF 原件
                            </Button>
                        )}
                    </Space>
                </Empty>
            </div>
        );
    }

    const visiblePages: number[] = [];
    for (let p = windowStart; p <= windowEnd; p += 1) {
        visiblePages.push(p);
    }

    return (
        <div className="flex flex-col gap-3">
            {/* 顶部导航与工具条 */}
            <div className="sticky top-0 z-10 rounded-lg border border-default surface-container px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
                <Space size={6} wrap>
                    <Button
                        size="small"
                        icon={<LeftOutlined />}
                        disabled={windowStart <= 1}
                        onClick={() => jumpToPage(Math.max(1, windowStart - MAX_WINDOW_PAGES))}
                    />
                    <span className="text-aux text-2">第</span>
                    <InputNumber
                        size="small"
                        min={1}
                        max={pageCount}
                        value={jumpInput}
                        onChange={v => setJumpInput(typeof v === 'number' ? v : 1)}
                        onPressEnter={() => jumpToPage(jumpInput)}
                        onBlur={() => {
                            if (jumpInput >= 1 && jumpInput <= pageCount && (jumpInput < windowStart || jumpInput > windowEnd)) {
                                jumpToPage(jumpInput);
                            }
                        }}
                        className="w-16"
                    />
                    <span className="text-aux text-3 tabular-nums">
                        / {pageCount} 页（当前显示 P.{windowStart}–{windowEnd}）
                    </span>
                    <Button
                        size="small"
                        icon={<RightOutlined />}
                        disabled={windowEnd >= pageCount}
                        onClick={() => jumpToPage(Math.min(pageCount, windowStart + MAX_WINDOW_PAGES))}
                    />
                </Space>

                <Space size={6} wrap>
                    {lowerTokens.length > 0 && matchedPages.length > 0 && (
                        <>
                            <Tag color="blue" className="m-0 tabular-nums">
                                命中页 {activeMatchedIdx + 1}/{matchedPages.length}（P.{matchedPages[activeMatchedIdx]?.pageNum}）
                            </Tag>
                            <Tooltip title="上一处命中页">
                                <Button
                                    size="small"
                                    icon={<UpOutlined />}
                                    onClick={() => handleStepMatchedPage(-1)}
                                />
                            </Tooltip>
                            <Tooltip title="下一处命中页">
                                <Button
                                    size="small"
                                    icon={<DownOutlined />}
                                    onClick={() => handleStepMatchedPage(1)}
                                />
                            </Tooltip>
                        </>
                    )}
                    <Tooltip title="强制重新调用百度文档解析覆盖当前缓存">
                        <Button
                            size="small"
                            icon={<ReloadOutlined />}
                            onClick={() => onRequestParse(record, true)}
                        >
                            重新解析
                        </Button>
                    </Tooltip>
                </Space>
            </div>

            {loadError && (
                <Alert type="error" showIcon message={loadError} />
            )}

            {/* 滑动页窗口内容区（最多同时挂载 5 页） */}
            <Spin spinning={loadingPages}>
                <div ref={containerRef} className="space-y-4">
                    {visiblePages.map(pageNum => {
                        const page = pagesCache[pageNum];
                        return (
                            <section
                                key={pageNum}
                                data-page-num={pageNum}
                                className="rounded-lg border border-default surface-container p-4 space-y-2"
                            >
                                <div className="flex items-center justify-between gap-2 pb-2 border-b border-default">
                                    <Space size={6} wrap>
                                        <span className="px-1.5 py-0.5 rounded surface-inset border border-default font-mono text-caption text-2 tabular-nums">
                                            P.{pageNum}
                                        </span>
                                        {page?.headings?.length ? (
                                            <Text type="secondary" className="text-caption truncate max-w-[420px]">
                                                {page.headings.join(' › ')}
                                            </Text>
                                        ) : null}
                                    </Space>
                                    {page && !page.markdown.trim() && (
                                        <span className="text-caption text-3">空白页</span>
                                    )}
                                </div>

                                {!page ? (
                                    <div className="py-4 text-aux text-3">正在加载第 {pageNum} 页…</div>
                                ) : !page.markdown.trim() ? (
                                    <div className="py-3 text-aux text-3">（该页无文本内容）</div>
                                ) : (
                                    <SanitizedMarkdownBody
                                        markdown={page.markdown}
                                        lowerTokens={lowerTokens}
                                        pageKey={`${sha256.slice(0, 8)}-p${pageNum}`}
                                    />
                                )}
                            </section>
                        );
                    })}
                </div>
            </Spin>

            {/* 底部翻页栏 */}
            {pageCount > MAX_WINDOW_PAGES && (
                <div className="flex items-center justify-between pt-1">
                    <Button
                        size="small"
                        icon={<LeftOutlined />}
                        disabled={windowStart <= 1}
                        onClick={() => jumpToPage(Math.max(1, windowStart - MAX_WINDOW_PAGES))}
                    >
                        上一组（5 页）
                    </Button>
                    <Text type="secondary" className="text-caption tabular-nums">
                        P.{windowStart}–{windowEnd} / 共 {pageCount} 页
                    </Text>
                    <Button
                        size="small"
                        icon={<RightOutlined />}
                        iconPosition="end"
                        disabled={windowEnd >= pageCount}
                        onClick={() => jumpToPage(Math.min(pageCount, windowStart + MAX_WINDOW_PAGES))}
                    >
                        下一组（5 页）
                    </Button>
                </div>
            )}
        </div>
    );
};

export default RegulationMarkdownReader;
