import { Megaphone } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { tryServerFetch } from '@/lib/api-server';
import { pick } from '@/lib/pick';
import { Panel, Tag } from '@/components/ui';
import p from './platform.module.css';
import s from '@/app/(app)/pages.module.css';

type Item = { id: string; title: string; titleAr: string | null; body: string; bodyAr: string | null; important: boolean; createdAt: string };

/** What the administration announced to this reader's role, on every start page. */
export async function News({ limit = 3 }: { limit?: number }) {
  const { m, f, locale } = await getI18n();
  const items = (await tryServerFetch<{ items: Item[] }>('notification', `/announcements?limit=${limit}`))?.items ?? [];
  return (
    <Panel title={m.announce.panel} flush={items.length > 0}>
      {items.length ? (
        <ul className={p.news}>
          {items.map((x) => (
            <li key={x.id}>
              <h3>
                <bdi>{pick(locale, x.title, x.titleAr)}</bdi>
                {x.important ? <Tag tone="warn" icon={<Megaphone size={13} aria-hidden />}>{m.announce.importantTag}</Tag> : null}
              </h3>
              <p dir="auto">{pick(locale, x.body, x.bodyAr)}</p>
              <small>{f.relative(x.createdAt)}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className={s.muted}>{m.announce.nothing}</p>
      )}
    </Panel>
  );
}
