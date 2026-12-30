import { AlertTriangle, ArrowUp, Clock, OctagonAlert } from 'lucide-react';
import { MAINTENANCE_PRIORITY_LABELS, MAINTENANCE_STATUS_LABELS, type MaintenancePriority, type MaintenanceStatus } from '@modaragna/contracts';
import type { Locale } from '@/lib/format';
import { Tag, type Tone } from '@/components/ui';

export const PRIORITY_TONE: Record<MaintenancePriority, Tone> = { emergency: 'bad', high: 'bad', medium: 'warn', low: 'neutral' };
export const STATUS_TONE: Record<MaintenanceStatus, Tone> = { reported: 'warn', reviewed: 'info', assigned: 'info', in_progress: 'info', resolved: 'ok', closed: 'neutral' };

const ICON = { emergency: OctagonAlert, high: ArrowUp, medium: null, low: null } as const;
export function PriorityTag({ priority, locale }: { priority: MaintenancePriority; locale: Locale }) {
  const Icon = ICON[priority];
  return <Tag tone={PRIORITY_TONE[priority]} icon={Icon ? <Icon size={13} aria-hidden /> : undefined}>{MAINTENANCE_PRIORITY_LABELS[locale][priority]}</Tag>;
}
export function StatusTag({ status, locale }: { status: MaintenanceStatus; locale: Locale }) {
  return <Tag tone={STATUS_TONE[status]}>{MAINTENANCE_STATUS_LABELS[locale][status]}</Tag>;
}
export function LateTag({ children }: { children: string }) {
  return <Tag tone="bad" icon={<Clock size={13} aria-hidden />}>{children}</Tag>;
}
export function RepeatTag({ children }: { children: string }) {
  return <Tag tone="warn" icon={<AlertTriangle size={13} aria-hidden />}>{children}</Tag>;
}
