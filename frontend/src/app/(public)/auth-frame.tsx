import Image from 'next/image';
import type { ReactNode } from 'react';
import { Building2, CalendarDays, CheckCircle2 } from 'lucide-react';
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
      <aside className={s.art} aria-label={m.common.appName}>
        <div className={s.artText}>
          <p className={s.artLine}>{m.auth.artLine}</p>
          <p className={s.artLead}>{m.auth.artLead}</p>
          <ul>
            <li>
              <CalendarDays size={18} aria-hidden />
              {m.auth.point_schedule}
            </li>
            <li>
              <CheckCircle2 size={18} aria-hidden />
              {m.auth.point_attendance}
            </li>
            <li>
              <Building2 size={18} aria-hidden />
              {m.auth.point_campus}
            </li>
          </ul>
        </div>
        <HallDrawing className={s.hall} />
      </aside>
    </div>
  );
}
