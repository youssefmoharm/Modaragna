import type { Metadata } from 'next';
import Link from 'next/link';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { ButtonLink, PageHeader, ui } from '@/components/ui';
import { CampusOps } from '@/components/home/campus-ops';
import { ItHome } from '@/components/home/it-home';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Dashboard' };

/** Administrators start on campus operations. IT starts on its systems and can switch to campus operations. */
export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await requireRole('administrator', 'it_administrator');
  const { m } = await getI18n();
  const sp = await searchParams;
  if (me.role === 'administrator')
    return (
      <>
        <PageHeader title={m.dash.title} lead={m.dash.lead} actions={<><ButtonLink href="/reports">{m.nav.reports}</ButtonLink><ButtonLink href="/rooms" variant="primary">{m.dash.more}</ButtonLink></>} />
        <CampusOps sp={sp} forIt={false} />
      </>
    );
  const campus = sp.view === 'campus';
  return (
    <>
      <PageHeader title={campus ? m.dash.title : m.homes.itTitle} lead={campus ? m.dash.lead : m.homes.itLead} />
      <div className={s.stack}>
        <nav className={ui.segmented} aria-label={m.homes.view} style={{ justifySelf: 'start' }}>
          <Link href="/dashboard" aria-current={campus ? undefined : 'page'}>{m.homes.systemsTab}</Link>
          <Link href="/dashboard?view=campus" aria-current={campus ? 'page' : undefined}>{m.homes.campusTab}</Link>
        </nav>
        {campus ? <CampusOps sp={sp} forIt /> : <ItHome />}
      </div>
    </>
  );
}
