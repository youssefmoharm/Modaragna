'use client';

import * as D from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import s from './ui.module.css';

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  wide,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  /** For forms with a side panel. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={s.overlay} />
        <D.Content className={wide ? `${s.dialog} ${s.dialogWide}` : s.dialog}>
          <D.Title>{title}</D.Title>
          {description ? <D.Description className={s.dialogDesc}>{description}</D.Description> : <D.Description className="visually-hidden">{title}</D.Description>}
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export function DialogActions({ children }: { children: ReactNode }) {
  return <div className={s.dialogActions}>{children}</div>;
}

/** Detail beside the page: slides in from the side, or up from the bottom on a phone. */
export function Drawer({ open, onOpenChange, title, sub, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; sub?: ReactNode; children: ReactNode }) {
  const { m } = useI18n();
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={s.overlay} />
        <D.Content className={s.drawer}>
          <div className={s.drawerHead}>
            <div>
              <D.Title>{title}</D.Title>
              {sub ? <D.Description className={s.dialogDesc}>{sub}</D.Description> : <D.Description className="visually-hidden">{title}</D.Description>}
            </div>
            <D.Close className={`${s.btn} ${s.ghost} ${s.icon}`} aria-label={m.common.close}>
              <X size={18} aria-hidden />
            </D.Close>
          </div>
          <div className={s.drawerBody}>{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
