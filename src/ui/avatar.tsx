import React, { useEffect, useMemo, useRef } from 'react';
import { useClient } from '../client/client';
import { pixelPortrait, portraitAgeBucket, PORTRAIT_ASPECT, type PortraitSpec } from '../render/portraits';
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

/**
 * A character's face as pixel art, `size` CSS pixels wide and a quarter taller. Each pixel of
 * the face covers two or three CSS pixels, so it has the same grain as the rest of the game.
 */
export function Avatar({ id, size = 48 }: { id: string; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = useClient((c) => specKey(c.s, id));
  const spec = useMemo(() => JSON.parse(key) as PortraitSpec, [key]);
  const cols = Math.round(size / (size >= 84 ? 3 : 2));
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const src = pixelPortrait(spec, cols);
    canvas.width = src.width;
    canvas.height = src.height;
    canvas.getContext('2d')!.drawImage(src, 0, 0);
  }, [spec, cols]);
  return <canvas ref={ref} className="pixel" role="img" aria-label={spec.name ? `Portrait of ${spec.name}` : 'Portrait'} style={{ ...frame, width: size, height: Math.round(size * PORTRAIT_ASPECT) }} />;
}
