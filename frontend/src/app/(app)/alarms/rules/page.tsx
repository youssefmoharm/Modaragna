import type { Metadata } from 'next';
import { can } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { Notice, PageHeader, Panel } from '@/components/ui';
import { RulesTable } from '@/components/alarms/rules';
import type { Rule } from '@/components/alarms/types';
import s from '../../pages.module.css';

export const metadata: Metadata = { title: 'Alarm rules' };

export default async function AlarmRulesPage() {
  const me = await requireRole('administrator', 'facility_manager', 'it_administrator');
  const { m } = await getI18n();
  const { items } = await serverFetch<{ items: Rule[] }>('notification', '/alarms/rules');
  const canEdit = can(me.role, 'alarms.configure');
  return (
    <>
      <PageHeader back={{ href: '/alarms', label: m.alarms.title }} title={m.alarms.rulesTitle} lead={m.alarms.rulesLead} />
      <div className={s.stack}>
        {canEdit ? null : <Notice>{m.alarms.rulesReadOnly}</Notice>}
        <Panel flush><RulesTable items={items} canEdit={canEdit} /></Panel>
      </div>
    </>
  );
}
