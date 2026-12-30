import type { Metadata } from 'next';
import Link from 'next/link';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { ui } from '@/components/ui';
import { CampusOps } from '@/components/home/campus-ops';
import { ItHome } from '@/components/home/it-home';

export const metadata: Metadata = { title: 'Dashboard' };

/** Administrators start on campus operations. IT starts on its systems and can switch to campus operations. */
export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await requireRole('administrator', 'it_administrator');
  const { m } = await getI18n();
  const sp = await searchParams;
  if (me.role === 'administrator') return <CampusOps sp={sp} forIt={false} />;
  const campus = sp.view === 'campus';
  const tabs = (
    <nav className={ui.segmented} aria-label={m.homes.view}>
      <Link href="/dashboard" aria-current={campus ? undefined : 'page'}>{m.homes.systemsTab}</Link>
      <Link href="/dashboard?view=campus" aria-current={campus ? 'page' : undefined}>{m.homes.campusTab}</Link>
    </nav>
  );
  return campus ? <CampusOps sp={sp} forIt tabs={tabs} /> : <ItHome tabs={tabs} />;
}
