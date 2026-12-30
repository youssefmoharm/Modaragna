import type { DISRUPTIONS, MaintenanceAction, MaintenanceCategory, MaintenancePriority, MaintenanceScorePart, MaintenanceStatus, SAFETY_IMPACTS } from '@modaragna/contracts';

export type Person = { fullName: string; fullNameAr: string | null; role?: string } | null;
export type Ticket = {
  id: string; number: number; reference: string; title: string; description: string;
  category: MaintenanceCategory; priority: MaintenancePriority; status: MaintenanceStatus;
  safety: (typeof SAFETY_IMPACTS)[number]; disruption: (typeof DISRUPTIONS)[number]; affectedPeople: number;
  score: number | null; scoreParts: MaintenanceScorePart[] | null; priorityChanged: boolean;
  spaceId: string; spaceName: string; spaceNameAr: string | null; buildingId: string; buildingCode: string; buildingName: string; buildingNameAr: string | null;
  equipmentId: string | null; equipmentName: string | null; equipmentNameAr: string | null;
  technician: { id: string; fullName: string; fullNameAr: string | null } | null; reporter: Person;
  createdAt: string; dueAt: string; clockFrom: string; reviewedAt: string | null; assignedAt: string | null; startedAt: string | null; resolvedAt: string | null; closedAt: string | null;
  resolution: string | null; overdue: boolean; recentReports: number; photoCount: number;
};
export type TicketPage = { items: Ticket[]; total: number; page: number; pageSize: number; repeatThreshold: { count: number; days: number } };
export type HistoryItem = {
  id: number; action: string; fromStatus: MaintenanceStatus | null; toStatus: MaintenanceStatus | null; text: string | null; internal: boolean; createdAt: string; actor: Person;
  detail: { technician?: string; technicianAr?: string | null; fromPriority?: MaintenancePriority; toPriority?: MaintenancePriority; fromCategory?: MaintenanceCategory; toCategory?: MaintenanceCategory };
};
export type TicketDetail = { ticket: Ticket; allowed: MaintenanceAction['action'][]; canSeeInternal: boolean; canAddPhoto: boolean; photos: { id: string }[]; related: (Pick<Ticket, 'id' | 'title' | 'status' | 'createdAt'> & { reference: string })[]; history: HistoryItem[] };
export type Technician = { id: string; fullName: string; fullNameAr: string | null; trade: MaintenanceCategory; phone: string | null; userId: string | null; active: boolean; openTickets: number };
export type RoomOption = { id: string; name: string; nameAr: string | null; buildingCode: string; equipment: { id: string; name: string; nameAr: string | null }[] };
export type MaintenanceSummary = { open: number; reported: number; reviewed: number; assigned: number; inProgress: number; awaitingClose: number; emergency: number; high: number; overdue: number; unassigned: number; resolved7d: number };
