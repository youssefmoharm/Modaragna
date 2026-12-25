import type { Metadata } from 'next';
import { Layers } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import type { Department } from '@/lib/departments';
import { Empty, PageHeader, Panel, ui } from '@/components/ui';
import { CatalogDelete, CatalogDialog } from '@/components/admin/catalog';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Departments' };

export default async function DepartmentsPage() {
  await requireRole('administrator');
  const { m, f } = await getI18n();
  const { items } = await serverFetch<{ items: (Department & { people: number })[] }>('user', '/departments');
  return (
    <>
      <PageHeader title={m.departments.title} lead={m.departments.lead} actions={<CatalogDialog kind="department" />} />
      <Panel flush>
        {items.length === 0 ? (
          <Empty icon={<Layers size={28} aria-hidden />} title={m.departments.empty} />
        ) : (
          <div className={ui.tableWrap} tabIndex={0}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>{m.departments.code}</th>
                  <th>{m.departments.name}</th>
                  <th>{m.departments.nameAr}</th>
                  <th className={ui.num}>{m.departments.people}</th>
                  <th><span className="visually-hidden">{m.common.actions}</span></th>
                </tr>
              </thead>
              <tbody>
                {items.map((d) => (
                  <tr key={d.id}>
                    <td><span className={ui.cellMain} dir="ltr">{d.code}</span></td>
                    <td>{d.name}</td>
                    <td dir="rtl" lang="ar">{d.nameAr ?? <span className={s.muted}>—</span>}</td>
                    <td className={ui.num}>{f.number(d.people)}</td>
                    <td>
                      <div className={s.row} style={{ justifyContent: 'flex-end' }}>
                        <CatalogDialog kind="department" item={d} />
                        <CatalogDelete kind="department" item={d} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
