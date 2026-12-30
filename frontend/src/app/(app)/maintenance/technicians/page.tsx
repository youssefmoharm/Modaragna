import type { Metadata } from 'next';
import { can } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch, tryServerFetch } from '@/lib/api-server';
import { PageHeader } from '@/components/ui';
import { Technicians, type Account } from '@/components/maintenance/technicians';
import type { Technician } from '@/components/maintenance/types';

export const metadata: Metadata = { title: 'Technicians' };

export default async function TechniciansPage() {
  const me = await requireRole('administrator', 'facility_manager', 'it_administrator');
  const { m } = await getI18n();
  const [list, staff] = await Promise.all([
    serverFetch<{ items: Technician[] }>('campus', '/maintenance/technicians'),
    // Only people who may read accounts can link one.
    can(me.role, 'users.read') ? tryServerFetch<{ items: Account[] }>('user', '/users?pageSize=100&active=true') : null,
  ]);
  return (
    <>
      <PageHeader back={{ href: '/maintenance', label: m.maint.title }} title={m.maint.technicians} lead={m.maint.techLead} />
      <Technicians items={list.items} canManage={can(me.role, 'technicians.manage')} accounts={staff ? staff.items.filter((x) => x.role !== 'student') : null} />
    </>
  );
}
