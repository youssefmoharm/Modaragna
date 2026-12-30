'use client';

import { useI18n } from '@/i18n/client';
import { fill, TIME_ZONE } from '@/lib/format';
import { pick } from '@/lib/pick';
import { Tag, type Tone } from '@/components/ui';
import type { GrantStatus, IncidentStatus, Lab, Rule, Severity } from './types';

/** A campus wall-clock time ("YYYY-MM-DDTHH:MM") as an ISO instant with the campus offset on that day. */
export function campusIso(local: string): string {
  const off = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${local}:00Z`))
    .find((p) => p.type === 'timeZoneName')!
    .value.replace('GMT', '');
  return `${local}:00${off || '+00:00'}`;
}

export const WEEK = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as const;

export function useLabText() {
  const { m, locale } = useI18n();
  return {
    labName: (code: string, name: string, nameAr: string | null) => `${code} · ${pick(locale, name, nameAr)}`,
    person: (p: { fullName: string; fullNameAr: string | null } | null) => (p ? pick(locale, p.fullName, p.fullNameAr) : '—'),
    hours: (l: Pick<Lab, 'accessDays' | 'openTime' | 'closeTime'>) =>
      fill(m.labs.hoursText, {
        days: WEEK.filter((d) => l.accessDays.includes(d)).map((d) => m.daysShort[d]).join(' '),
        open: l.openTime,
        close: l.closeTime,
      }),
    rule: (r: Rule) => m.labs[`rule_${r}`],
  };
}

const SEVERITY_TONE: Record<Severity, Tone> = { low: 'info', medium: 'warn', high: 'bad' };
export function SeverityTag({ severity }: { severity: Severity }) {
  const { m } = useI18n();
  return <Tag tone={SEVERITY_TONE[severity]}>{m.labs[`severity_${severity}`]}</Tag>;
}

const ISTATUS_TONE: Record<IncidentStatus, Tone> = { open: 'bad', acknowledged: 'warn', investigating: 'info', resolved: 'ok' };
export function IncidentStatusTag({ status }: { status: IncidentStatus }) {
  const { m } = useI18n();
  return <Tag tone={ISTATUS_TONE[status]}>{m.labs[`istatus_${status}`]}</Tag>;
}

const GRANT_TONE: Record<GrantStatus, Tone> = { requested: 'info', active: 'ok', rejected: 'bad', revoked: 'neutral' };
export function GrantTag({ status }: { status: GrantStatus }) {
  const { m } = useI18n();
  return <Tag tone={GRANT_TONE[status]}>{m.labs[`grantStatus_${status}`]}</Tag>;
}

export function ResultTag({ decision }: { decision: 'allowed' | 'denied' }) {
  const { m } = useI18n();
  return <Tag tone={decision === 'allowed' ? 'ok' : 'bad'}>{m.labs[`result_${decision}`]}</Tag>;
}
