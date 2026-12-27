import { IconCheck, IconChevronDown, IconPlus, IconSearch, IconShare } from './Icons';

interface ReadingProps {
    name: string;
    onToggle: () => void;
    diff: number;
    onlyDiff: boolean;
    onDiff: () => void;
    query: string;
    onQuery: (value: string) => void;
    onAdd: () => void;
    onShare: () => void;
}

export default function CompareReadingBar(p: ReadingProps) {
    return (
        <div className="m-reading-bar">
            <button type="button" className="m-reading-group" aria-expanded={false}
                aria-label={`展开对比组与显示选项，当前${p.name}`} onClick={p.onToggle}>
                <span>{p.name}</span><IconChevronDown />
            </button>
            <button type="button" className="m-reading-diff" disabled={!p.diff}
                aria-pressed={p.onlyDiff} onClick={p.onDiff}>
                {p.onlyDiff && <IconCheck />}{p.diff ? `仅差异 ${p.diff}` : '全部一致'}
            </button>
            <div className="m-reading-search">
                <IconSearch />
                <input type="search" value={p.query} aria-label="搜参数或数值" placeholder="搜参数或数值"
                    onChange={e => p.onQuery(e.target.value)} />
            </div>
            <button type="button" className="m-reading-add" aria-label="加车" onClick={p.onAdd}>
                <IconPlus size={19} /><span>加车</span>
            </button>
            <button type="button" aria-label="分享对比报告" onClick={p.onShare}><IconShare size={19} /></button>
        </div>
    );
}
