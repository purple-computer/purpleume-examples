import { useEffect, useMemo, useState, type RefObject } from 'react';

import { bestGrid, type Grid } from './layout';

/** Measures the container with a ResizeObserver and picks the column count with the largest tiles. */
export function useGridLayout(ref: RefObject<HTMLElement | null>, count: number): Grid {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return useMemo(() => bestGrid(count, size.width, size.height), [count, size.width, size.height]);
}
