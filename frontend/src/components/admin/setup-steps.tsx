import { CircleCheck } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { tryServerFetch } from '@/lib/api-server';
import { ButtonLink, Panel, Tag } from '@/components/ui';
import s from '@/app/(app)/pages.module.css';

/** What a new live installation still needs before people can use it. Shown to the administrator until every step has data. */
export async function SetupSteps() {
  const { m } = await getI18n();
  const t = m.setup;
  const [departments, spaces, students, courses, sessions] = await Promise.all([
    tryServerFetch<{ items: unknown[] }>('user', '/departments').then((r) => r?.items.length),
    tryServerFetch<{ items: unknown[] }>('campus', '/spaces').then((r) => r?.items.length),
    tryServerFetch<{ total: number }>('user', '/users?role=student&pageSize=5').then((r) => r?.total),
    tryServerFetch<{ items: unknown[] }>('user', '/courses').then((r) => r?.items.length),
    tryServerFetch<{ items: unknown[] }>('timetable', '/sessions').then((r) => r?.items.length),
  ]);
  const steps = [
    { key: 'departments', href: '/departments', n: departments },
    { key: 'rooms', href: '/campus', n: spaces },
    { key: 'people', href: '/users', n: students },
    { key: 'courses', href: '/courses', n: courses },
    { key: 'timetable', href: '/timetable', n: sessions },
  ] as const;
  // A service that did not answer is not the same as an empty one, so it never brings the panel back.
  if (!steps.some((x) => x.n === 0)) return null;
  return (
    <Panel title={t.title} description={t.lead} id="setup" flush>
      <ol className={s.list}>
        {steps.map((x) => (
          <li key={x.key} className={s.spread}>
            <div>
              <div className={s.itemTitle}>{t[x.key]}</div>
              <div className={s.itemMeta}>{t[`${x.key}Note`]}</div>
            </div>
            {x.n === 0 ? <ButtonLink href={x.href} size="small">{m.recordings.open}</ButtonLink> : <Tag tone="ok" icon={<CircleCheck size={12} aria-hidden />}>{t.done}</Tag>}
          </li>
        ))}
      </ol>
    </Panel>
  );
}
