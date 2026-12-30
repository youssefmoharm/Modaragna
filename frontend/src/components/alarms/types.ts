import type { AlarmAction, AlarmCategory, AlarmEventType, AlarmSeverity, AlarmStatus, AlarmTeam } from '@modaragna/contracts';

export type AlarmPerson = { id: string; fullName: string; fullNameAr: string | null; role: AlarmTeam } | null;
export type AlarmParams = Record<string, string | number>;
export type Alarm = {
  id: string; reference: string; type: AlarmEventType; category: AlarmCategory; severity: AlarmSeverity; status: AlarmStatus; params: AlarmParams;
  place: string | null; placeAr: string | null; link: string | null; simulated: boolean; occurrences: number; buildingId: string | null;
  assignedTeam: AlarmTeam | null; assignee: AlarmPerson; acknowledger: AlarmPerson; resolver: AlarmPerson; escalationLevel: number; nextEscalationAt: string | null;
  detectedAt: string; lastSeenAt: string; acknowledgedAt: string | null; resolvedAt: string | null; closedAt: string | null; resolution: string | null;
};
export type AlarmList = { items: Alarm[]; total: number; page: number; pages: number; categories: AlarmCategory[] };
export type AlarmActivity = { id: number; alarmId: string; action: string; at: string; reference: string; type: AlarmEventType; severity: AlarmSeverity; params: AlarmParams; actor: AlarmPerson };
export type AlarmSummary = {
  open: number; critical: number; unacknowledged: number; escalated: number; resolvedWeek: number; severity: Record<AlarmSeverity, number>;
  byCategory: { category: AlarmCategory; n: number }[]; byBuilding: { buildingId: string; n: number }[]; daily: { day: string; n: number }[];
  averages: { acknowledgeMinutes: number | null; resolveMinutes: number | null; raised: number; escalated: number };
  activity: AlarmActivity[];
};
export type AlarmHistory = { id: number; action: string; from: AlarmStatus | null; to: AlarmStatus | null; detail: { from?: AlarmSeverity; to?: AlarmSeverity; people?: number; roles?: AlarmTeam[]; team?: AlarmTeam; userId?: string | null }; text: string | null; at: string; actor: AlarmPerson; system: boolean };
export type AlarmDetail = { alarm: Alarm; rule: { roles: AlarmTeam[]; escalateAfterMinutes: number | null; escalateTo: AlarmTeam[] }; history: AlarmHistory[]; allowed: AlarmAction['action'][] };
export type Rule = {
  type: AlarmEventType; category: AlarmCategory; severity: AlarmSeverity; enabled: boolean; gradedBySource?: boolean; thresholds?: Partial<Record<AlarmSeverity, number>> | null;
  roles: AlarmTeam[]; escalateAfterMinutes: number | null; escalateTo: AlarmTeam[]; changedAt: string | null;
};
