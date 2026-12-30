import Image from 'next/image';
import type { ReactNode } from 'react';
import { SignInHall } from '@/components/plan/hall';
import { DEMO_ROLES } from './demo-roles';
import { cx } from '@/components/ui';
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
      <aside className={cx('on-navy', s.art)} aria-label={m.common.appName}>
        <div className={s.artText}>
          <p className={s.artLine}>{m.auth.artLine}</p>
          <p className={s.artLead}>{m.auth.artLead}</p>
        </div>
        <SignInHall name={locale === 'ar' ? m.common.appNameAr : m.common.appName} className={s.hall} roles={DEMO_ROLES.map((r) => m.roles[r])} />
      </aside>
    </div>
  );
}
