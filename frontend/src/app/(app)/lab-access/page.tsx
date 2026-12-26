import type { Metadata } from 'next';
import Link from 'next/link';
import { getI18n } from '@/i18n/server';
import { getPlatform, requireRole } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { Notice, PageHeader, Panel, ui } from '@/components/ui';
import { MyLabs } from '@/components/labs/my-labs';
import { GrantAccess, GrantList } from '@/components/labs/grants';
import { PolicyList } from '@/components/labs/policies';
import { Simulator } from '@/components/labs/simulator';
import { AddReader, ReaderList } from '@/components/labs/door-readers';
import { AttemptLog } from '@/components/labs/attempt-log';
import { fill } from '@/lib/format';
import type { Attempt, DoorReader, Grant, Lab, PersonOption } from '@/components/labs/types';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Laboratory access' };

const ADMIN_VIEWS = ['grants', 'policies', 'log'] as const;
const IT_VIEWS = ['simulator', 'log'] as const;
const LIVE_IT_VIEWS = ['readers', 'log'] as const;
const RESULTS = ['all', 'denied', 'allowed'] as const;

/** Teaching staff with laboratory access in scope: the people a grant or a simulated check can be about. */
async function teachingStaff(): Promise<PersonOption[]> {
  const [ins, tas] = await Promise.all(
    ['instructor', 'teaching_assistant'].map((role) =>
      serverFetch<{ items: PersonOption[] }>('user', `/users?role=${role}&status=active&pageSize=100`),
    ),
  );
  return [...ins!.items, ...tas!.items].sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export default async function LabAccessPage({ searchParams }: { searchParams: Promise<{ view?: string; result?: string }> }) {
  const me = await requireRole('instructor', 'teaching_assistant', 'administrator', 'it_administrator');
  const { m, f } = await getI18n();
  const { simulated } = await getPlatform();
  const sp = await searchParams;
  const { items: labs } = await serverFetch<{ items: Lab[] }>('campus', '/lab-access/labs');

  if (me.role === 'instructor' || me.role === 'teaching_assistant') {
    return (
      <>
        <PageHeader title={m.labs.title} lead={simulated ? m.labs.leadTeaching : m.live.labsTeaching} />
        <div className={s.stack}>
          {simulated ? <Notice tone="info">{m.labs.simulatedBanner}</Notice> : null}
          <MyLabs labs={labs} canRequest={me.role === 'instructor'} simulated={simulated} />
        </div>
      </>
    );
  }

  const admin = me.role === 'administrator';
  const views: readonly string[] = admin ? ADMIN_VIEWS : simulated ? IT_VIEWS : LIVE_IT_VIEWS;
  const readers = simulated ? [] : (await serverFetch<{ items: DoorReader[] }>('campus', '/lab-access/readers')).items;
  const banner = simulated ? m.labs.simulatedBanner : readers.length ? fill(m.live.readerConnected, { n: f.number(readers.length) }) : m.live.labsBanner;
  const view = views.includes(sp.view ?? '') ? sp.view! : views[0]!;
  const result = (RESULTS as readonly string[]).includes(sp.result ?? '') ? sp.result! : 'all';

  let body: React.ReactNode;
  let actions: React.ReactNode = null;
  if (view === 'log') {
    const q = result === 'all' ? '' : `?decision=${result}`;
    const { items } = await serverFetch<{ items: Attempt[] }>('campus', `/lab-access/attempts${q}`);
    body = (
      <>
        <nav className={ui.segmented} aria-label={m.labs.result} style={{ justifySelf: 'start' }}>
          {RESULTS.map((r) => (
            <Link key={r} href={`/lab-access?view=log&result=${r}`} aria-current={r === result ? 'page' : undefined}>
              {m.labs[r === 'all' ? 'filterAll' : r === 'denied' ? 'filterDenied' : 'filterAllowed']}
            </Link>
          ))}
        </nav>
        <Panel flush>
          <AttemptLog items={items} incidentLinks />
        </Panel>
      </>
    );
  } else if (view === 'readers') {
    actions = <AddReader labs={labs} />;
    body = (
      <Panel title={m.live.readers} description={m.live.readersLead}>
        <ReaderList items={readers} />
      </Panel>
    );
  } else if (view === 'policies') {
    const { items: depts } = await serverFetch<{ items: { id: string; code: string }[] }>('user', '/departments');
    body = (
      <Panel flush>
        <PolicyList labs={labs} departments={Object.fromEntries(depts.map((d) => [d.id, d.code]))} />
      </Panel>
    );
  } else if (view === 'simulator') {
    body = (
      <Panel title={m.labs.simTitle} description={m.labs.simLead} id="sim">
        <Simulator labs={labs} people={await teachingStaff()} />
      </Panel>
    );
  } else {
    const [{ items }, people] = await Promise.all([serverFetch<{ items: Grant[] }>('campus', '/lab-access/grants'), teachingStaff()]);
    actions = <GrantAccess labs={labs} people={people} />;
    body = (
      <Panel flush>
        <GrantList items={items} />
      </Panel>
    );
  }

  return (
    <>
      <PageHeader title={m.labs.title} lead={admin ? m.labs.leadAdmin : simulated ? m.labs.leadIt : m.live.labsIt} actions={actions} />
      <div className={s.stack}>
        <Notice tone="info">{banner}</Notice>
        <nav className={ui.segmented} aria-label={m.labs.title} style={{ justifySelf: 'start' }}>
          {views.map((v) => (
            <Link key={v} href={`/lab-access?view=${v}`} aria-current={v === view ? 'page' : undefined}>
              {v === 'readers' ? m.live.readers : m.labs[`view_${v as 'grants'}`]}
            </Link>
          ))}
        </nav>
        {body}
      </div>
    </>
  );
}
