/**
 * Laboratory access decisions. Deterministic rules checked in a fixed order; the first that
 * applies decides, and its name is stored with the attempt so every decision can be explained.
 *
 *   1. inactive_account   the account is deactivated                         → deny
 *   2. lab_unavailable    the laboratory is marked unavailable                → deny
 *   3. outside_hours      outside the laboratory's opening days or hours      → deny
 *   4. grant              an active grant for this person and laboratory      → allow
 *   5. unrestricted       the laboratory is not restricted                    → allow (instructors and TAs)
 *   6. ta_needs_grant     a teaching assistant without a grant                → deny
 *   7. department         an instructor of the laboratory's department        → allow
 *   8. other_department   an instructor of another department                 → deny
 *   9. role_not_permitted any other role without a grant                      → deny
 */
export type Lab = {
  id: string;
  kind: string;
  status: string;
  restricted: boolean;
  effectiveDepartmentId: string | null;
  accessDays: string[];
  accessOpenMin: number;
  accessCloseMin: number;
};
export type Person = { id: string; role: string; active: boolean; departmentId: string | null };
export type Grant = { id: string; validFrom: string | Date; validUntil: string | Date | null };
export type Decision = { decision: 'allowed' | 'denied'; rule: string; grantId: string | null };

export const LAB_DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'] as const;

/** Weekday and minute of the day on campus. */
export function campusClock(at: Date, tz = process.env.CAMPUS_TZ ?? 'Africa/Cairo') {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { weekday: get('weekday').toLowerCase().slice(0, 3), minute: Number(get('hour')) * 60 + Number(get('minute')) };
}

export function decide(lab: Lab, person: Person, grants: Grant[], at: Date, tz?: string): Decision {
  const deny = (rule: string): Decision => ({ decision: 'denied', rule, grantId: null });
  if (!person.active) return deny('inactive_account');
  if (lab.status !== 'available') return deny('lab_unavailable');
  const { weekday, minute } = campusClock(at, tz);
  if (!lab.accessDays.includes(weekday) || minute < lab.accessOpenMin || minute >= lab.accessCloseMin) return deny('outside_hours');
  const grant = grants.find((g) => new Date(g.validFrom) <= at && (g.validUntil === null || new Date(g.validUntil) > at));
  if (grant) return { decision: 'allowed', rule: 'grant', grantId: grant.id };
  const teaching = person.role === 'instructor' || person.role === 'teaching_assistant';
  if (!lab.restricted && teaching) return { decision: 'allowed', rule: 'unrestricted', grantId: null };
  if (person.role === 'teaching_assistant') return deny('ta_needs_grant');
  if (person.role === 'instructor') {
    if (person.departmentId && person.departmentId === lab.effectiveDepartmentId) return { decision: 'allowed', rule: 'department', grantId: null };
    return deny('other_department');
  }
  return deny('role_not_permitted');
}

/**
 * Severity of the IT alert for a refusal. Repeats within 15 minutes raise it to high, because
 * someone trying again and again is the pattern worth a person's attention.
 */
export function severity(rule: string, recentDenials: number): 'low' | 'medium' | 'high' {
  if (recentDenials >= 3) return 'high';
  if (rule === 'outside_hours' || rule === 'lab_unavailable') return 'low';
  return 'medium';
}
