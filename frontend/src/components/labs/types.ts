export type Weekday = 'sat' | 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri';
export type Rule =
  | 'grant' | 'department' | 'unrestricted' | 'inactive_account' | 'lab_unavailable'
  | 'outside_hours' | 'ta_needs_grant' | 'other_department' | 'role_not_permitted' | 'unknown_card';
type Person = { fullName: string; fullNameAr: string | null } | null;

export type Lab = {
  id: string;
  name: string;
  nameAr: string | null;
  building: string;
  capacity?: number;
  status: string;
  restricted: boolean;
  departmentId: string | null;
  accessDays: Weekday[];
  openTime: string;
  closeTime: string;
  now?: { decision: 'allowed' | 'denied'; rule: Rule; grantId: string | null };
  grants?: { id: string; status: GrantStatus; validFrom: string | null; validUntil: string | null; note: string | null }[];
};

export type GrantStatus = 'requested' | 'active' | 'rejected' | 'revoked';
export type Grant = {
  id: string;
  spaceId: string;
  userId: string;
  status: GrantStatus;
  reason: string;
  validFrom: string | null;
  validUntil: string | null;
  decisionNote: string | null;
  createdAt: string;
  spaceName: string;
  spaceNameAr: string | null;
  buildingCode: string;
  person: Person;
};

export type Attempt = {
  id: number;
  spaceId: string;
  userId: string | null;
  userRole: string | null;
  attemptedAt: string;
  decision: 'allowed' | 'denied';
  rule: Rule;
  source: 'self_service_simulated' | 'it_simulator' | 'door_reader';
  incidentId: string | null;
  spaceName: string;
  spaceNameAr: string | null;
  buildingCode: string;
  person: Person;
};

export type Severity = 'low' | 'medium' | 'high';
export type IncidentStatus = 'open' | 'acknowledged' | 'investigating' | 'resolved';
export type Incident = {
  id: string;
  spaceId: string;
  userId: string;
  severity: Severity;
  status: IncidentStatus;
  reason: Rule;
  attemptCount: number;
  firstAt: string;
  lastAt: string;
  resolution: string | null;
  spaceName: string;
  spaceNameAr: string | null;
  buildingCode: string;
  person: Person;
};
export type IncidentNote = {
  id: number;
  action: 'note' | 'acknowledged' | 'investigating' | 'resolved' | 'reopened';
  text: string | null;
  createdAt: string;
  author: Person;
};

export type DoorReader = { id: string; spaceId: string; label: string; lastSeenAt: string | null; spaceName: string; spaceNameAr: string | null; buildingCode: string };

export type PersonOption = { id: string; fullName: string; fullNameAr: string | null; role: string };
