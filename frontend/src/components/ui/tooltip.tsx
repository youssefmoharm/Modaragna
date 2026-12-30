'use client';

import * as T from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';
import s from './ui.module.css';

/** A short name shown on hover or focus. `on` lets a caller switch it off when the name is already visible. */
export function Tooltip({ label, on = true, side = 'right', children }: { label: string; on?: boolean; side?: 'top' | 'right' | 'bottom' | 'left'; children: ReactNode }) {
  if (!on) return <>{children}</>;
  return (
    <T.Provider delayDuration={150}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content side={side} sideOffset={8} className={s.tooltip}>
            {label}
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}
