import { getI18n } from '@/i18n/server';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';
import { ALARM_SEVERITY_LABELS } from '@modaragna/contracts';
import { Feed } from '@/components/home/parts';
import { alarmText, CATEGORY_ICON, SEVERITY_TONE } from './parts';
import type { Alarm, AlarmActivity, AlarmHistory } from './types';

/** The action names that need no extra facts, for short lists. */
export async function ActivityFeed({ items }: { items: AlarmActivity[] }) {
  const { m, f, locale } = await getI18n();
  const t = m.alarms as Record<string, string>;
  return (
    <Feed
      items={items.map((x) => {
        const Icon = CATEGORY_ICON[x.type.startsWith('lab.') ? 'lab_access' : (x.type.split('.')[0] as 'system')];
        return {
          key: String(x.id), icon: <Icon size={15} />, tone: x.action === 'resolved' || x.action === 'closed' || x.action === 'condition_cleared' ? ('ok' as const) : SEVERITY_TONE[x.severity],
          title: alarmText(locale, x, 'title'),
          sub: `${['assigned', 'severity_changed', 'escalated'].includes(x.action) ? { assigned: t.act_assign, severity_changed: t.act_escalate, escalated: t.statEscalated }[x.action as 'assigned'] : t[`h_${x.action}`]} · ${x.actor ? pick(locale, x.actor.fullName, x.actor.fullNameAr) : t.system}`,
          when: f.relative(x.at), href: `/alarms/${x.alarmId}`,
        };
      })}
    />
  );
}

/** Open alarms on a start page. */
export async function AlarmFeed({ items }: { items: Alarm[] }) {
  const { m, f, locale } = await getI18n();
  return (
    <Feed
      items={items.map((a) => {
        const Icon = CATEGORY_ICON[a.category];
        return { key: a.id, icon: <Icon size={15} />, tone: SEVERITY_TONE[a.severity], title: alarmText(locale, a, 'title'), sub: `${ALARM_SEVERITY_LABELS[locale][a.severity]} · ${fill(m.alarms.openFor, { time: f.span((Date.now() - Date.parse(a.detectedAt)) / 60_000) })}`, href: `/alarms/${a.id}` };
      })}
    />
  );
}

export async function sayAlarm(h: AlarmHistory, names: Map<string, string>) {
  const { m, locale } = await getI18n();
  const and = new Intl.ListFormat(locale === 'ar' ? 'ar' : 'en', { type: 'conjunction' });
  const d = h.detail;
  return fill((m.alarms as Record<string, string>)[`h_${h.action}`] ?? h.action, {
    n: d.people ?? 0,
    from: d.from ? ALARM_SEVERITY_LABELS[locale][d.from] : '',
    to: h.action === 'severity_changed' && d.to ? ALARM_SEVERITY_LABELS[locale][d.to] : d.userId ? (names.get(d.userId) ?? (d.team ? m.roles[d.team] : '')) : d.team ? m.roles[d.team] : and.format((d.roles ?? []).map((r) => m.roles[r])),
  });
}
