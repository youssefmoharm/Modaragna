import Image from 'next/image';
import type { ReactNode } from 'react';
import { HallDrawing } from '@/components/plan/tiers';
import { getI18n } from '@/i18n/server';
import { LocaleLink } from './locale-link';
import s from './auth.module.css';

export async function AuthFrame({ children }: { children: ReactNode }) {
  const { m, locale } = await getI18n();
  return (
    <div className={s.page}>
      <div className={s.formSide}>
        <div className={s.top}>
          <span className={s.logo}>
            <Image src="/logo.png" alt={`${m.common.appName} | ${m.common.appNameAr}`} width={720} height={391} priority />
          </span>
          <LocaleLink />
        </div>
        <main className={s.formWrap}>{children}</main>
        <p className={s.foot}>© 2026 {locale === 'ar' ? m.common.appNameAr : m.common.appName}</p>
      </div>
      <div className={s.art} aria-hidden>
        <HallDrawing className={s.hall} />
        <p className={s.artText}>{m.auth.artLine}</p>
      </div>
    </div>
  );
}
