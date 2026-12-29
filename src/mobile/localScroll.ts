// 只移动当前正文。scrollIntoView 会沿祖先链继续滚动，导致固定页头遮住分区导航。
export function scrollPanelTo(target: HTMLElement | null) {
    const panel = target?.closest<HTMLElement>('.m-content');
    if (!target || !panel) return;
    const inset = parseFloat(getComputedStyle(panel).paddingTop) || 0;
    const delta = target.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    panel.scrollTop = Math.max(0, panel.scrollTop + delta - panel.clientTop - inset);
}
