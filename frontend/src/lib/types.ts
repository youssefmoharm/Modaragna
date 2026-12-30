/** Response shapes from the services, as the web app uses them. */
import type { Role } from '@modaragna/contracts';

export type Weekday = 'sat' | 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri';

export type Course = {
  id: string;
  code: string;
  title: string;
  titleAr: string | null;
  term: string;
  enrolled: number;
  instructors: { id: string; fullName: string; fullNameAr?: string | null }[];
};

export type TimetableSession = {
  id: string;
  courseId: string;
  instructorId: string;
  roomId: string;
  weekday: Weekday;
  startTime: string;
  endTime: string;
  course: { code: string; title: string; titleAr: string | null; enrolled: number; term?: string | null };
  instructor: { fullName: string; fullNameAr: string | null; departmentId?: string | null };
  room: { name: string; nameAr: string | null; building: string; buildingId?: string | null; capacity: number; kind: string; status?: string; hasAttendanceCamera: boolean };
  /** Coming dates on which this weekly class is called off. */
  cancelled?: { date: string; reason: string }[];
};

/** One entry of the timetable by date: a weekly class on one of its dates, or a room booked once. */
export type CalendarItem = Omit<TimetableSession, 'cancelled'> & { kind: 'class' | 'booking'; date: string; purpose: string | null; cancelled: { reason: string } | null };

export type OpenOccurrence = {
  id: string;
  courseId: string;
  roomId: string;
  method: 'qr_code' | 'face_recognition';
  startsAt: string;
  endsAt: string;
  status: 'present' | 'late' | 'absent' | null;
};

export type AttendanceRecord = {
  id: string;
  courseId: string;
  sessionId: string;
  recordedAt: string;
  method: 'face_recognition' | 'qr_code' | 'instructor_correction';
  status: 'present' | 'late' | 'absent';
  heldOn: string;
  startsAt: string;
};

export type PublishedMinutesItem = {
  id: string;
  recordingId: string;
  courseId: string;
  lectureTitle: string;
  lectureDate: string;
  publishedAt: string;
  generator: string;
  excerpt: string;
  quizCount: number;
};

export type MinutesContent = {
  summary: string;
  keyConcepts: string[];
  actionItems: string[];
  quiz: { question: string; options: string[]; answerIndex: number }[];
};

export type AreaStatus = 'unavailable' | 'empty' | 'normal' | 'near_full' | 'full';

export type TwinBuilding = {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
  planX: number;
  planY: number;
  planW: number;
  planH: number;
  sharedAreas: number;
  unavailableAreas: number;
  capacity: number;
  count: number | null;
  percent: number | null;
  status: AreaStatus;
  prediction: { predicted: number; percent: number; lowConfidence: boolean } | null;
  overcrowdedAreas: number;
  openRecommendations: { id: string; kind: string }[];
};

export type TwinArea = {
  areaId: string;
  name: string;
  nameAr: string | null;
  areaType: string;
  floor: number;
  buildingId: string;
  buildingCode: string;
  capacity: number;
  count: number | null;
  countedAt: string | null;
  status: AreaStatus;
  unavailableReason: string | null;
  prediction: { predicted: number; lowConfidence: boolean; historyDays: number; windowEnd: string } | null;
  flags: string[];
};

export type NotificationItem = {
  id: string;
  type: string;
  titleKey: string;
  bodyKey: string;
  params: Record<string, string | number>;
  link: string | null;
  severity?: 'low' | 'medium' | 'high' | 'critical' | null;
  /** Arrived inside the reader's own quiet hours: listed, but not popped up. */
  quiet?: boolean;
  createdAt: string;
  readAt: string | null;
};

export type UserRow = {
  id: string;
  email: string;
  fullName: string;
  fullNameAr: string | null;
  role: Role;
  studentNumber: string | null;
  active: boolean;
  lockedUntil: string | null;
  createdAt: string;
  lastSignIn?: string | null;
};
