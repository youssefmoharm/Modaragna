import { getI18n } from '@/i18n/server';
import { fill } from '@/lib/format';
import { ButtonLink } from './index';
import s from '@/app/(app)/pages.module.css';

/** Previous and next for a long list. Every filter stays in the address. */
export async function Pager({ path, params, page, pages }: { path: string; params: URLSearchParams; page: number; pages: number }) {
  const { m } = await getI18n();
  if (pages <= 1) return null;
  const link = (p: number) => {
    const u = new URLSearchParams(params);
    if (p > 1) u.set('page', String(p));
    else u.delete('page');
    return `${path}?${u}`;
  };
  const text = fill(m.common.pageOf, { page, pages });
  return (
    <nav className={s.spread} aria-label={text}>
      <span className={s.muted}>{text}</span>
      <div className={s.row}>
        {page > 1 ? <ButtonLink href={link(page - 1)} size="small">{m.common.previous}</ButtonLink> : null}
        {page < pages ? <ButtonLink href={link(page + 1)} size="small">{m.common.next}</ButtonLink> : null}
      </div>
    </nav>
  );
}
