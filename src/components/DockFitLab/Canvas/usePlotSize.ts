import { useLayoutEffect, useState, type RefObject } from 'react';

export function usePlotSize(ref: RefObject<SVGSVGElement | null>) {
  const [size, setSize] = useState({ vbW: 640, vbH: 420 });
  useLayoutEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    const observer = new ResizeObserver(
      ([
        {
          contentRect: { width, height },
        },
      ]) => {
        if (width && height) setSize({ vbW: width, vbH: height });
      },
    );
    observer.observe(svg);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

export function svgPoint(svg: SVGSVGElement, e: React.MouseEvent) {
  return new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
}
