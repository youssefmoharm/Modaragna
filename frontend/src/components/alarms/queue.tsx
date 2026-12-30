'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Button, Notice, Tag } from '@/components/ui';
import { useSubmit } from '@/components/ui/use-submit';
import { AlarmStatusTag, alarmText, CATEGORY_ICON, isOpen, SeverityTag } from './parts';
import type { Alarm } from './types';
import s from './alarms.module.css';

export function AlarmQueue({ items }: { items: Alarm[] }) {
  const { m, f, locale } = useI18n();
  const t = m.alarms;
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const [on, setOn] = useState<string | null>(null);
  const acknowledge = async (id: string) => {
    setOn(id);
    if ((await run(() => api(`/notifications/alarms/${id}/actions`, { method: 'POST', body: { action: 'acknowledge' } }))) !== undefined) router.refresh();
  };
  return (
    <>
      {flash?.tone === 'bad' ? <Notice tone="bad" live>{flash.text}</Notice> : null}
      <ul className={s.queue}>
        {items.map((a) => {
          const Icon = CATEGORY_ICON[a.category];
          const open = isOpen(a.status);
          const waiting = a.status === 'detected' || a.status === 'active';
          return (
            <li key={a.id} data-severity={a.severity} data-over={!open}>
              <span className={s.seat} aria-hidden><Icon size={19} /></span>
              <div className={s.main}>
                <Link href={`/alarms/${a.id}`} className={s.title}>{alarmText(locale, a, 'title')}</Link>
                <p className={s.body}>{alarmText(locale, a, 'body')}</p>
                <p className={s.meta}>
                  <SeverityTag severity={a.severity} locale={locale} />
                  <AlarmStatusTag status={a.status} locale={locale} />
                  {a.escalationLevel > 0 && open ? <Tag tone="bad">{fill(t.escalated, { n: a.escalationLevel })}</Tag> : null}
                  <bdi dir="ltr">{a.reference}</bdi>
                  <span suppressHydrationWarning>{open ? fill(t.openFor, { time: f.span((Date.now() - Date.parse(a.detectedAt)) / 60_000) }) : f.dateTime(a.detectedAt)}</span>
                  {a.occurrences > 1 ? <span>{fill(t.times, { n: a.occurrences })}</span> : null}
                  {a.assignee ? <span>{pick(locale, a.assignee.fullName, a.assignee.fullNameAr)}</span> : a.assignedTeam ? <span>{m.roles[a.assignedTeam]}</span> : null}
                  {a.simulated ? <span>{t.simulated}</span> : null}
                </p>
              </div>
              {waiting ? (
                <div className={s.side}>
                  <Button size="small" busy={busy && on === a.id} onClick={() => acknowledge(a.id)} aria-label={fill(t.acknowledgeNow, { ref: a.reference })}>
                    {t.act_acknowledge}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}
