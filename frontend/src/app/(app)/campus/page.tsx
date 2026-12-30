import type { Metadata } from 'next';
import Link from 'next/link';
import { Camera } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { hhmm, WEEK } from '@/lib/clock';
import { pick } from '@/lib/pick';
import { Empty, PageHeader, Panel, Tag, ui } from '@/components/ui';
import { BuildingDialog, DeleteSpace, SpaceDialog, type BuildingRow, type EquipmentType, type SpaceRow } from '@/components/admin/campus-forms';
import type { Department } from '@/lib/departments';
import { ImportCsv } from '@/components/admin/import-csv';
import { DeleteBuilding } from '@/components/admin/delete-building';
import s from '../pages.module.css';
import c from './campus.module.css';

export const metadata: Metadata = { title: 'Buildings and rooms' };

type Building = BuildingRow & { spaceCount: number; sharedAreaCount: number; sharedCapacity: number };

export default async function CampusAdminPage({ searchParams }: { searchParams: Promise<{ building?: string }> }) {
  await requireRole('administrator');
  const sp = await searchParams;
  const { m, f, locale } = await getI18n();
  const [{ items: buildings }, { items: departments }, { items: equipmentTypes }] = await Promise.all([
    serverFetch<{ items: Building[] }>('campus', '/buildings'),
    serverFetch<{ items: Department[] }>('user', '/departments'),
    serverFetch<{ items: EquipmentType[] }>('campus', '/equipment'),
  ]);
  const deptCode = new Map(departments.map((d) => [d.id, d.code]));
  const selected = buildings.find((b) => b.id === sp.building) ?? buildings[0];
  const detail = selected ? await serverFetch<{ building: BuildingRow; spaces: SpaceRow[] }>('campus', `/buildings/${selected.id}`) : null;
  return (
    <>
      <PageHeader title={m.campusAdmin.title} lead={m.campusAdmin.lead} actions={<><ImportCsv kind="rooms" /><BuildingDialog departments={departments} /></>} />
      {buildings.length === 0 ? (
        <Panel>
          <Empty title={m.campusAdmin.noBuildings} />
        </Panel>
      ) : (
        <div className={c.layout}>
          <Panel title={m.campusAdmin.buildings} flush>
            <ul className={c.buildings}>
              {buildings.map((b) => (
                <li key={b.id}>
                  <Link href={`/campus?building=${b.id}`} aria-current={b.id === selected?.id ? 'page' : undefined} className={c.building}>
                    <span className={c.code}>{b.code}</span>
                    <span>
                      <span className={s.itemTitle}>{pick(locale, b.name, b.nameAr)}</span>
                      <span className={s.itemMeta}>
                        {fill(m.campusAdmin.spaces, { count: f.number(b.spaceCount) })}
                        {b.departmentId && deptCode.get(b.departmentId) ? ` · ${deptCode.get(b.departmentId)}` : ''}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
          {detail && selected ? (
            <Panel
              title={fill(m.campusAdmin.spacesOf, { building: pick(locale, detail.building.name, detail.building.nameAr) })}
              description={detail.building.openDays ? fill(m.campusAdmin.openLine, { days: WEEK.filter((d) => detail.building.openDays!.includes(d)).map((d) => m.days[d]).join(locale === 'ar' ? '، ' : ', '), opens: hhmm(detail.building.openMin!), closes: hhmm(detail.building.closeMin!) }) : m.campusAdmin.openAlways}
              actions={
                <>
                  <BuildingDialog building={detail.building} departments={departments} />
                  {selected.spaceCount === 0 ? <DeleteBuilding id={selected.id} name={selected.name} /> : null}
                  <SpaceDialog buildingId={selected.id} departments={departments} equipmentTypes={equipmentTypes} />
                </>
              }
              flush
            >
              {detail.spaces.length === 0 ? (
                <Empty title={m.campusAdmin.noSpaces} />
              ) : (
                <div className={ui.tableWrap} tabIndex={0}>
                  <table className={ui.table}>
                    <thead>
                      <tr>
                        <th>{m.campusAdmin.name}</th>
                        <th>{m.campusAdmin.kind}</th>
                        <th className={ui.num}>{m.campusAdmin.floor}</th>
                        <th className={ui.num}>{m.campusAdmin.capacity}</th>
                        <th>{m.campusAdmin.department}</th>
                        <th>{m.campusAdmin.status}</th>
                        <th className={ui.num}>{m.campusAdmin.cameras}</th>
                        <th><span className="visually-hidden">{m.common.edit}</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.spaces.map((x) => (
                        <tr key={x.id}>
                          <td>
                            <span className={ui.cellMain}>{pick(locale, x.name, x.nameAr)}</span>
                            {x.kind === 'shared_area' && x.areaType ? <span className={ui.cellSub}>{m.campusAdmin[`area_${x.areaType}`]}</span> : null}
                            {x.equipment.length ? (
                              <span className={ui.cellSub}>{x.equipment.map((e) => `${pick(locale, e.name, e.nameAr)}${e.quantity > 1 ? ` × ${e.quantity}` : ''}`).join(locale === 'ar' ? '، ' : ', ')}</span>
                            ) : null}
                          </td>
                          <td>
                            {m.campusAdmin[`kind_${x.kind}`]}
                            {x.restricted ? <span className={ui.cellSub}>{m.campusAdmin.restrictedShort}</span> : null}
                          </td>
                          <td className={ui.num}>{f.number(x.floor)}</td>
                          <td className={ui.num}>{f.number(x.capacity)}</td>
                          <td>
                            {(x.departmentId ?? detail.building.departmentId) ? (
                              deptCode.get((x.departmentId ?? detail.building.departmentId)!)
                            ) : (
                              <span className={s.muted}>—</span>
                            )}
                          </td>
                          <td>
                            {x.status === 'unavailable' ? (
                              <>
                                <Tag tone="warn">{m.campusAdmin.status_unavailable}</Tag>
                                {x.unavailableReason ? <span className={ui.cellSub}>{x.unavailableReason}</span> : null}
                              </>
                            ) : (
                              <Tag tone="ok">{m.campusAdmin.status_available}</Tag>
                            )}
                          </td>
                          <td className={ui.num}>
                            {x.cameraCount ? (
                              <Link href="/campus/cameras" className={c.cams}>
                                <Camera size={14} aria-hidden />
                                {f.number(x.cameraCount)}
                              </Link>
                            ) : (
                              <span className={s.muted}>0</span>
                            )}
                          </td>
                          <td>
                            <div className={c.rowActions}>
                              <SpaceDialog buildingId={selected.id} space={x} departments={departments} equipmentTypes={equipmentTypes} />
                              <DeleteSpace space={x} />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          ) : null}
        </div>
      )}
    </>
  );
}
