import Link from 'next/link';
import { CircleCheck } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { Empty, Panel } from '@/components/ui';
import { AlarmFeed } from '@/components/alarms/feed';
import type { AlarmList } from '@/components/alarms/types';
import s from '@/app/(app)/pages.module.css';

/** The open alarms this role works with, most serious first. */
export async function AlarmPanel({ alarms }: { alarms: AlarmList | null }) {
  const { m } = await getI18n();
  const t = m.homes;
  return (
    <Panel title={t.alarmsTitle} description={t.alarmsLead} actions={<Link href="/alarms" className={s.small}>{t.seeAll}</Link>} flush>
      {alarms?.items.length ? <AlarmFeed items={alarms.items.slice(0, 5)} /> : <Empty icon={<CircleCheck size={22} aria-hidden />} title={alarms ? t.alarmsNone : m.common.notAvailable} />}
    </Panel>
  );
}
