import type { NotificationItem } from './types';

/**
 * Whether an alert is about something that has stopped working or needs someone now. It is read from what the
 * alert itself carries: the fault's own priority, the incident's severity, or a kind that is always a failure.
 */
export function isHighPriority(n: Pick<NotificationItem, 'type' | 'titleKey' | 'params'>) {
  return (
    n.type === 'camera_offline' ||
    n.params.priority === 'high' ||
    n.titleKey.startsWith('minutes_failed') ||
    n.titleKey.startsWith('maintenance_repeat') ||
    n.titleKey === 'lab_access_alert.title.high'
  );
}
