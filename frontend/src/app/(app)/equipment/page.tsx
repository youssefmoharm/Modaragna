import type { Metadata } from 'next';
import { Wrench } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { Empty, PageHeader, Panel, ui } from '@/components/ui';
import { CatalogDelete, CatalogDialog } from '@/components/admin/catalog';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Equipment' };

type Row = { id: string; code: string; name: string; nameAr: string | null; roomCount: number };

export default async function EquipmentPage() {
  await requireRole('administrator', 'it_administrator');
  const { m, f } = await getI18n();
  const { items } = await serverFetch<{ items: Row[] }>('campus', '/equipment');
  return (
    <>
      <PageHeader title={m.equipment.title} lead={m.equipment.lead} actions={<CatalogDialog kind="equipment" />} />
      <Panel flush>
        {items.length === 0 ? (
          <Empty icon={<Wrench size={28} aria-hidden />} title={m.equipment.empty} />
        ) : (
          <div className={ui.tableWrap} tabIndex={0}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>{m.equipment.code}</th>
                  <th>{m.equipment.name}</th>
                  <th>{m.equipment.nameAr}</th>
                  <th className={ui.num}>{m.equipment.rooms}</th>
                  <th><span className="visually-hidden">{m.common.actions}</span></th>
                </tr>
              </thead>
              <tbody>
                {items.map((e) => (
                  <tr key={e.id}>
                    <td><span className={ui.cellMain} dir="ltr">{e.code}</span></td>
                    <td>{e.name}</td>
                    <td dir="rtl" lang="ar">{e.nameAr ?? <span className={s.muted}>—</span>}</td>
                    <td className={ui.num}>{f.number(e.roomCount)}</td>
                    <td>
                      <div className={s.row} style={{ justifyContent: 'flex-end' }}>
                        {e.roomCount === 0 ? <CatalogDelete kind="equipment" item={e} /> : null}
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
