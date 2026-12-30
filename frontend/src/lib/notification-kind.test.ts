import { describe, expect, it } from 'vitest';
import { isHighPriority } from './notification-kind';

const n = (type: string, titleKey: string, params = {}) => isHighPriority({ type, titleKey, params });

describe('isHighPriority', () => {
  it('follows the priority the reporter gave a fault', () => {
    expect(n('maintenance', 'maintenance_new.title', { priority: 'high' })).toBe(true);
    expect(n('maintenance', 'maintenance_new.title', { priority: 'medium' })).toBe(false);
  });
  it('follows the severity of a lab access incident', () => {
    expect(n('lab_access_alert', 'lab_access_alert.title.high')).toBe(true);
    expect(n('lab_access_alert', 'lab_access_alert.title.low')).toBe(false);
  });
  it('raises failures and leaves news alone', () => {
    expect(n('camera_offline', 'camera_offline.title')).toBe(true);
    expect(n('minutes_ready', 'minutes_failed.title')).toBe(true);
    expect(n('minutes_ready', 'minutes_ready.title')).toBe(false);
    expect(n('timetable_change', 'timetable_change.title')).toBe(false);
  });
});
