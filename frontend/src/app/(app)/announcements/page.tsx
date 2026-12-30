import type { Metadata } from 'next';
import { Megaphone } from 'lucide-react';
import type { Role } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Empty, PageHeader, Panel, Tag } from '@/components/ui';
import { NewAnnouncement, Withdraw } from '@/components/platform/announcements';
import p from '@/components/platform/platform.module.css';

export const metadata: Metadata = { title: 'Announcements' };

type Item = { id: string; title: string; titleAr: string | null; body: string; bodyAr: string | null; audience: Role[]; important: boolean; expiresOn: string | null; createdAt: string; withdrawnAt: string | null; live: boolean };

export default async function AnnouncementsPage() {
  await requireRole('administrator');
  const { m, f, locale } = await getI18n();
  const t = m.announce;
  const { items } = await serverFetch<{ items: Item[] }>('notification', '/announcements/all');
  return (
    <>
      <PageHeader title={t.title} lead={t.lead} actions={<NewAnnouncement />} />
      <Panel flush>
        {items.length ? (
          <ul className={p.news}>
            {items.map((x) => (
              <li key={x.id}>
                <div className={p.newsRow}>
                  <h3>
                    <bdi>{pick(locale, x.title, x.titleAr)}</bdi>
                    <Tag tone={x.live ? 'ok' : 'neutral'}>{x.live ? t.live : x.withdrawnAt ? t.withdrawn : t.ended}</Tag>
                    {x.important ? <Tag tone="warn">{t.importantTag}</Tag> : null}
                  </h3>
                  {x.live ? <Withdraw id={x.id} /> : null}
                </div>
                <p dir="auto">{pick(locale, x.body, x.bodyAr)}</p>
                <small>
                  {[f.dateTime(x.createdAt), x.audience.length ? x.audience.map((r) => m.roles[r]).join(locale === 'ar' ? '، ' : ', ') : t.everyone, x.expiresOn ? fill(t.until, { date: f.date(x.expiresOn) }) : null].filter(Boolean).join(' · ')}
                </small>
              </li>
            ))}
          </ul>
        ) : (
          <Empty icon={<Megaphone aria-hidden />} title={t.none}>{t.noneLead}</Empty>
        )}
      </Panel>
    </>
  );
}
