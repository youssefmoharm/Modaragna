import type { Metadata } from 'next';
import Link from 'next/link';
import { ROLES, type Role } from '@modaragna/contracts';
import { Lock } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Avatar, Button, ButtonLink, Empty, Input, PageHeader, Panel, Select, Tag, ui } from '@/components/ui';
import { ImportCsv } from '@/components/admin/import-csv';
import { UserCreate } from '@/components/admin/user-create';
import type { Department } from '@/lib/departments';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Users' };

type Row = {
  id: string;
  email: string;
  fullName: string;
  fullNameAr: string | null;
  role: Role;
  studentNumber: string | null;
  active: boolean;
  lockedUntil: string | null;
  lastSignIn: string | null;
  departmentCode: string | null;
};

const PAGE_SIZE = 25;

export default async function UsersPage({ searchParams }: { searchParams: Promise<{ q?: string; role?: string; status?: string; page?: string }> }) {
  const me = await requireRole('administrator', 'it_administrator');
  const canManage = me.role === 'administrator';
  const sp = await searchParams;
  const { m, f, locale } = await getI18n();
  const role = ROLES.includes(sp.role as Role) ? (sp.role as Role) : undefined;
  const status = sp.status === 'active' || sp.status === 'inactive' ? sp.status : 'all';
  const page = Math.max(1, Number(sp.page) || 1);
  const q = (sp.q ?? '').slice(0, 100);
  const qs = new URLSearchParams({ status, page: String(page), pageSize: String(PAGE_SIZE) });
  if (q) qs.set('q', q);
  if (role) qs.set('role', role);
  const [data, departments] = await Promise.all([
    serverFetch<{ items: Row[]; total: number }>('user', `/users?${qs}`),
    canManage ? serverFetch<{ items: Department[] }>('user', '/departments').then((r) => r.items) : Promise.resolve([] as Department[]),
  ]);
  const pages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const link = (p: number) => {
    const u = new URLSearchParams();
    if (q) u.set('q', q);
    if (role) u.set('role', role);
    if (status !== 'all') u.set('status', status);
    if (p > 1) u.set('page', String(p));
    const str = u.toString();
    return `/users${str ? `?${str}` : ''}`;
  };
  const now = Date.now();
  return (
    <>
      <PageHeader title={m.users.title} lead={canManage ? m.users.lead : m.users.leadReadOnly} actions={canManage ? <><ImportCsv kind="people" /><UserCreate departments={departments} /></> : undefined} />
      <form className={s.toolbar} method="get" role="search">
        <div style={{ flex: '2 1 260px' }}>
          <label className={ui.label} htmlFor="f-q">{m.users.search}</label>
          <Input id="f-q" name="q" type="search" defaultValue={q} />
        </div>
        <div>
          <label className={ui.label} htmlFor="f-role">{m.users.role}</label>
          <Select id="f-role" name="role" defaultValue={role ?? ''}>
            <option value="">{m.users.anyRole}</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>{m.roles[r]}</option>
            ))}
          </Select>
        </div>
        <div>
          <label className={ui.label} htmlFor="f-status">{m.users.status}</label>
          <Select id="f-status" name="status" defaultValue={status}>
            <option value="all">{m.users.any}</option>
            <option value="active">{m.users.active}</option>
            <option value="inactive">{m.users.inactive}</option>
          </Select>
        </div>
        <Button type="submit" style={{ minWidth: 0 }}>{m.users.filter}</Button>
      </form>
      <Panel title={fill(m.users.count, { shown: data.items.length, total: data.total })} flush>
        {data.items.length === 0 ? (
          <Empty title={m.users.empty} />
        ) : (
          <div className={ui.tableWrap} tabIndex={0}>
            <table className={ui.table}>
              <thead>
                <tr>
                  <th>{m.users.name}</th>
                  <th>{m.users.role}</th>
                  <th>{m.users.department}</th>
                  <th>{m.users.status}</th>
                  <th>{m.users.lastSignIn}</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((u) => {
                  const locked = u.lockedUntil && new Date(u.lockedUntil).getTime() > now;
                  return (
                    <tr key={u.id}>
                      <td>
                        <div className={ui.person}>
                          <Avatar name={pick(locale, u.fullName, u.fullNameAr)} />
                          <div>
                            <Link href={`/users/${u.id}`} className={ui.cellMain}>{pick(locale, u.fullName, u.fullNameAr)}</Link>
                            <span className={ui.cellSub}><bdi dir="ltr">{u.email}{u.studentNumber ? ` · ${u.studentNumber}` : ''}</bdi></span>
                          </div>
                        </div>
                      </td>
                      <td>{m.roles[u.role]}</td>
                      <td>{u.departmentCode ?? <span className={s.muted}>—</span>}</td>
                      <td>
                        {!u.active ? (
                          <Tag>{m.users.inactive}</Tag>
                        ) : locked ? (
                          <Tag tone="warn" icon={<Lock size={12} aria-hidden />}>{m.users.locked}</Tag>
                        ) : (
                          <Tag tone="ok">{m.users.active}</Tag>
                        )}
                      </td>
                      <td>{u.lastSignIn ? f.dateTime(u.lastSignIn) : <span className={s.muted}>{m.users.never}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {pages > 1 ? (
        <nav className={s.spread} style={{ marginBlockStart: '1rem' }} aria-label={fill(m.common.pageOf, { page, pages })}>
          <span className={s.muted}>{fill(m.common.pageOf, { page, pages })}</span>
          <div className={s.row}>
            {page > 1 ? <ButtonLink href={link(page - 1)} size="small">{m.users.prev}</ButtonLink> : null}
            {page < pages ? <ButtonLink href={link(page + 1)} size="small">{m.users.next}</ButtonLink> : null}
          </div>
        </nav>
      ) : null}
    </>
  );
}
