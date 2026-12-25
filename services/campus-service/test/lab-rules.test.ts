import { describe, expect, it } from 'vitest';
import { campusClock, decide, severity, type Lab, type Person } from '../src/lab-rules.js';

const lab: Lab = {
  id: 'lab', kind: 'laboratory', status: 'available', restricted: true, effectiveDepartmentId: 'cse',
  accessDays: ['sat', 'sun', 'mon', 'tue', 'wed', 'thu'], accessOpenMin: 480, accessCloseMin: 1200,
};
const person = (over: Partial<Person> = {}): Person => ({ id: 'p', role: 'instructor', active: true, departmentId: 'cse', ...over });
// Sunday 2027-01-03 10:00 in Cairo (UTC+2).
const open = new Date('2027-01-03T08:00:00Z');

describe('lab access rules', () => {
  it('lets an instructor of the lab’s department in during opening hours', () => {
    expect(decide(lab, person(), [], open, 'Africa/Cairo')).toEqual({ decision: 'allowed', rule: 'department', grantId: null });
  });
  it('refuses other departments, TAs and other roles without a grant', () => {
    expect(decide(lab, person({ departmentId: 'sci' }), [], open, 'Africa/Cairo').rule).toBe('other_department');
    expect(decide(lab, person({ role: 'teaching_assistant' }), [], open, 'Africa/Cairo').rule).toBe('ta_needs_grant');
    expect(decide(lab, person({ role: 'student' }), [], open, 'Africa/Cairo').rule).toBe('role_not_permitted');
  });
  it('honours a grant only while it is valid', () => {
    const g = { id: 'g', validFrom: '2027-01-01T00:00:00Z', validUntil: '2027-01-04T00:00:00Z' };
    expect(decide(lab, person({ role: 'teaching_assistant' }), [g], open, 'Africa/Cairo')).toEqual({ decision: 'allowed', rule: 'grant', grantId: 'g' });
    expect(decide(lab, person({ role: 'teaching_assistant' }), [g], new Date('2027-01-05T08:00:00Z'), 'Africa/Cairo').rule).toBe('ta_needs_grant');
    expect(decide(lab, person({ departmentId: 'sci' }), [{ id: 'p', validFrom: '2027-01-01T00:00:00Z', validUntil: null }], open, 'Africa/Cairo').rule).toBe('grant');
  });
  it('checks account, availability and hours before any permission, so a grant never overrides them', () => {
    const g = [{ id: 'g', validFrom: '2026-01-01T00:00:00Z', validUntil: null }];
    expect(decide(lab, person({ active: false }), g, open, 'Africa/Cairo').rule).toBe('inactive_account');
    expect(decide({ ...lab, status: 'unavailable' }, person(), g, open, 'Africa/Cairo').rule).toBe('lab_unavailable');
    expect(decide(lab, person(), g, new Date('2027-01-03T19:30:00Z'), 'Africa/Cairo').rule).toBe('outside_hours'); // 21:30 local
    expect(decide(lab, person(), g, new Date('2027-01-01T08:00:00Z'), 'Africa/Cairo').rule).toBe('outside_hours'); // a Friday
  });
  it('lets teaching staff into unrestricted labs, but nobody else', () => {
    const free = { ...lab, restricted: false };
    expect(decide(free, person({ role: 'teaching_assistant', departmentId: 'sci' }), [], open, 'Africa/Cairo').rule).toBe('unrestricted');
    expect(decide(free, person({ role: 'student' }), [], open, 'Africa/Cairo').decision).toBe('denied');
  });
  it('rates repeated refusals as high severity', () => {
    expect(severity('outside_hours', 1)).toBe('low');
    expect(severity('ta_needs_grant', 1)).toBe('medium');
    expect(severity('outside_hours', 3)).toBe('high');
  });
  it('reads the campus clock in its own time zone', () => {
    expect(campusClock(open, 'Africa/Cairo')).toEqual({ weekday: 'sun', minute: 600 });
  });
});
