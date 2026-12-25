import type { CSSProperties } from 'react';

/**
 * Gives a course the same hue on every screen, worked out from its code so nothing has to be stored.
 * The hue only helps the eye: the code is always written next to it.
 */
export function courseColor(code: string | undefined): CSSProperties {
  let h = 7;
  for (const ch of code ?? '') h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return { ['--course' as string]: `var(--course-${(h % 6) + 1})` };
}
