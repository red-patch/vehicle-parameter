import { useLayoutEffect, useRef, useState } from 'react';

interface Props {
  svg: string;
  summary: boolean;
  background: string;
}

export function CargoDrawing({ svg, summary, background }: Props) {
  const [zoomed, setZoomed] = useState(false);
  const viewport = useRef<HTMLButtonElement>(null);
  const focus = useRef({ u: 0.5, v: 0.5 });
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const moved = useRef(false);

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !zoomed) return;
    el.scrollLeft = focus.current.u * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = focus.current.v * el.scrollHeight - el.clientHeight / 2;
  }, [zoomed]);

  return (
    <button
      ref={viewport}
      type="button"
      className={`cargo-drawing ${summary ? 'is-sheet' : ''} ${zoomed ? 'is-zoomed' : ''}`}
      title={zoomed ? '适应画布' : '放大查看'}
      aria-pressed={zoomed}
      style={{ background }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setZoomed(false);
      }}
      onPointerDown={(event) => {
        moved.current = false;
        if (!zoomed || event.pointerType !== 'mouse' || event.button !== 0) return;
        const el = event.currentTarget;
        el.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop };
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (!start) return;
        const dx = event.clientX - start.x,
          dy = event.clientY - start.y;
        if (Math.hypot(dx, dy) < 4 && !moved.current) return;
        moved.current = true;
        event.currentTarget.scrollLeft = start.left - dx;
        event.currentTarget.scrollTop = start.top - dy;
      }}
      onClick={(event) => {
        if (moved.current && event.detail !== 0) return;
        const img = event.currentTarget.querySelector('img');
        if (!zoomed && img && img.naturalWidth && img.naturalHeight) {
          // object-fit: contain 会留白，按有效图幅换算点选位置。
          const r = img.getBoundingClientRect();
          const k = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
          focus.current =
            event.detail === 0 || !k
              ? { u: 0.5, v: 0.5 }
              : {
                  u: 0.5 + (event.clientX - r.left - r.width / 2) / (img.naturalWidth * k),
                  v: 0.5 + (event.clientY - r.top - r.height / 2) / (img.naturalHeight * k),
                };
        }
        setZoomed((z) => !z);
      }}
    >
      <img
        draggable={false}
        alt={summary ? '货箱汇总图纸' : '货箱剖面图'}
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
      />
    </button>
  );
}
