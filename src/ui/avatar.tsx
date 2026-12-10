import React, { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useClient } from '../client/client';
import { portraitCanvas, portraitAgeBucket, PORTRAIT_ASPECT, type PortraitSpec } from '../render/portraits';
import { yearFrac } from '../sim/core/time';
import type { GameState } from '../sim/types';

const frame: React.CSSProperties = {
  display: 'block',
  flex: 'none',
  border: '1px solid var(--border-strong)',
  background: '#0d131c',
  boxSizing: 'content-box',
};

/** Everything the portrait depends on, as a string that only changes when the picture would. */
function specKey(s: GameState | null, id: string): string {
  const c = s?.characters[id];
  if (!s || !c) return JSON.stringify({ id } satisfies PortraitSpec);
  const spec: PortraitSpec = {
    id,
    name: c.name,
    // The dead keep the face they had when they died
    age: portraitAgeBucket((c.alive ? yearFrac(s.day) : c.died ?? yearFrac(s.day)) - c.born),
    culture: c.nationId ? s.nations[c.nationId]?.nameCulture : undefined,
    role: c.role,
    alive: c.alive,
  };
  return JSON.stringify(spec);
}

// Browser zoom and moving between screens both change the pixel ratio, and both fire a resize.
const onResize = (cb: () => void) => {
  window.addEventListener('resize', cb);
  return () => window.removeEventListener('resize', cb);
};
const pixelRatio = () => Math.min(3, Math.max(1, window.devicePixelRatio || 1));

/** Portrait of a character, `size` CSS pixels wide and a quarter taller, drawn at the device pixel ratio. */
export function Avatar({ id, size = 48 }: { id: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = useClient((c) => specKey(c.s, id));
  const dpr = useSyncExternalStore(onResize, pixelRatio);
  const spec = useMemo(() => JSON.parse(key) as PortraitSpec, [key]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const src = portraitCanvas(spec, size * dpr);
    canvas.width = src.width;
    canvas.height = src.height;
    canvas.getContext('2d')!.drawImage(src, 0, 0);
  }, [spec, size, dpr]);
  return <canvas ref={ref} role="img" aria-label={spec.name ? `Portrait of ${spec.name}` : 'Portrait'} style={{ ...frame, width: size, height: Math.round(size * PORTRAIT_ASPECT) }} />;
}
