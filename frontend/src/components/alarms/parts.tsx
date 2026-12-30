import type { ReactNode } from 'react';
import { Bell, DoorOpen, FlaskConical, CalendarClock, Info, OctagonAlert, ServerCog, TriangleAlert, Users, Wrench, type LucideIcon } from 'lucide-react';
import { ALARM_SEVERITY_LABELS, ALARM_STATUS_LABELS, renderNotification, type AlarmCategory, type AlarmSeverity, type AlarmStatus } from '@modaragna/contracts';
import type { Locale } from '@/lib/format';
import { Tag, type Tone } from '@/components/ui';
import type { Alarm } from './types';

export const SEVERITY_TONE: Record<AlarmSeverity, Tone> = { critical: 'bad', high: 'bad', medium: 'warn', low: 'info' };
const SEVERITY_ICON: Record<AlarmSeverity, LucideIcon> = { critical: OctagonAlert, high: TriangleAlert, medium: Bell, low: Info };
export const CATEGORY_ICON: Record<AlarmCategory, LucideIcon> = { timetable: CalendarClock, room: DoorOpen, occupancy: Users, maintenance: Wrench, lab_access: FlaskConical, system: ServerCog };
const STATUS_TONE: Record<AlarmStatus, Tone> = { detected: 'warn', active: 'warn', acknowledged: 'info', investigating: 'info', resolved: 'ok', closed: 'neutral' };

export function SeverityTag({ severity, locale }: { severity: AlarmSeverity; locale: Locale }): ReactNode {
  const Icon = SEVERITY_ICON[severity];
  return <Tag tone={SEVERITY_TONE[severity]} icon={<Icon size={13} aria-hidden />}>{ALARM_SEVERITY_LABELS[locale][severity]}</Tag>;
}
export function AlarmStatusTag({ status, locale }: { status: AlarmStatus; locale: Locale }) {
  return <Tag tone={STATUS_TONE[status]}>{ALARM_STATUS_LABELS[locale][status]}</Tag>;
}
/** The alarm in words: what happened, the facts, and what to do about it. */
export const alarmText = (locale: Locale, a: Pick<Alarm, 'type' | 'params'>, part: 'title' | 'body' | 'action') => renderNotification(locale, `alarm.${a.type}.${part}`, a.params);
export const isOpen = (s: AlarmStatus) => s !== 'resolved' && s !== 'closed';
