/** Layout of the rooms, attendance, timetable, maintenance and operations reports in both languages. */
import {
  ALARM_CATEGORY_LABELS, ALARM_TYPE_LABELS, alarmCategoriesFor, MAINTENANCE_CATEGORY_LABELS, MAINTENANCE_PRIORITY_LABELS, MAINTENANCE_STATUS_LABELS, WEEKDAY_LABELS, type Role,
} from '@modaragna/contracts';
import type { ReportLang, Table } from './render.js';

type Row = Record<string, unknown>;
export type OperationsType = 'rooms' | 'attendance' | 'timetable' | 'maintenance' | 'operations';
export const OPERATIONS_TYPES: readonly string[] = ['rooms', 'attendance', 'timetable', 'maintenance', 'operations'];

const EN = {
  rooms: 'Room use report', attendance: 'Attendance report', timetable: 'Timetable report', maintenance: 'Maintenance report', operations: 'Smart Alarm report',
  noteRooms: 'Time booked is the share of the teaching day (08:00–20:00, Saturday to Thursday) taken by classes and bookings. Seats filled comes from attendance headcounts.',
  noteAttendance: (min: number) => `Only totals per course; no student is named. Arriving more than ${min} minutes after the start counts as late. Late students are part of the attendance share.`,
  noteCorrections: (n: number) => `Marks changed by instructors: ${n}.`,
  noteTimetable: (r: Row) => `${r.classes} weekly classes met ${r.meetings} times, with ${r.bookings} one-off bookings. ${r.cancelled} dates were cancelled. In the period ${r.added} classes were added, ${r.moved} moved and ${r.removed} removed.`,
  noteMaintenance: (r: Row) => `${r.reported} faults reported, ${r.resolved} fixed, ${r.late} past their target time, ${r.reopened} reopened. Half were fixed within ${r.medianHours ?? '—'} hours.`,
  noteOperations: 'Alarms first raised in the period, for the fields your role works with.',
  noteTargets: 'Target times: emergency 4 hours, high 24 hours, medium 3 days, low 7 days.',
  roomsTable: 'Rooms', byCourse: 'By course', byWeek: 'By week', byDay: 'By day', byInstructor: 'Teaching load', cancellations: 'Cancelled classes', conflicts: 'Refused double bookings', requests: 'Room requests',
  byBuilding: 'By building', byCategory: 'By category', byPriority: 'By priority', technicians: 'Technicians', recurring: 'Repeated faults', overdue: 'Overdue now', alarms: 'Alarms',
  building: 'Building', room: 'Room', kind: 'Type', capacity: 'Seats', hours: 'Booked hours', timePercent: 'Time booked %', held: 'Classes held', averagePresent: 'Avg people', peakPresent: 'Peak', seatFill: 'Seats filled %', verdict: 'Remark',
  course: 'Course', title: 'Title', enrolled: 'Enrolled', present: 'On time', late: 'Late', absent: 'Absent', percent: 'Attendance %', week: 'Week from', day: 'Day', classes: 'Classes', meetings: 'Meetings', teachingHours: 'Hours', instructor: 'Instructor',
  date: 'Date', time: 'Time', reason: 'Reason', count: 'Count', status: 'Status', averagePriority: 'Avg priority', averageHours: 'Avg hours', reported: 'Reported', resolved: 'Fixed', overTarget: 'Past target',
  category: 'Category', priority: 'Priority', technician: 'Technician', trade: 'Trade', open: 'Open', overdueCol: 'Overdue', item: 'Item', reference: 'Number', due: 'Due',
  alarm: 'Alarm', field: 'Field', raised: 'Raised', serious: 'High or critical', escalated: 'Escalated', ack: 'Avg minutes to answer', solve: 'Avg minutes to solve',
  underused: 'Little used', crowded: 'Crowded', normal: 'Normal', unavailable: 'Out of use', classroom: 'Classroom', laboratory: 'Laboratory', none: 'Nobody yet',
  request: { pending: 'Waiting', approved: 'Approved', rejected: 'Refused', cancelled: 'Withdrawn', alternative_offered: 'Other room offered' } as Record<string, string>,
};
const AR: typeof EN = {
  rooms: 'تقرير استخدام القاعات', attendance: 'تقرير الحضور', timetable: 'تقرير الجدول', maintenance: 'تقرير الصيانة', operations: 'تقرير الإنذار الذكي',
  noteRooms: 'الوقت المحجوز هو نسبة اليوم الدراسي (08:00–20:00 من السبت إلى الخميس) المشغولة بالمحاضرات والحجوزات. المقاعد المشغولة من أعداد الحضور.',
  noteAttendance: (min) => `إجماليات لكل مقرر دون ذكر أي طالب. الوصول بعد البداية بأكثر من ${min} دقيقة يُعد تأخرًا. نسبة الحضور تشمل المتأخرين.`,
  noteCorrections: (n) => `العلامات التي عدّلها المحاضرون: ${n}.`,
  noteTimetable: (r) => `عُقدت ${r.classes} محاضرة أسبوعية ${r.meetings} مرة، مع ${r.bookings} حجز لمرة واحدة. أُلغي ${r.cancelled} موعد. خلال الفترة أُضيفت ${r.added} محاضرة ونُقلت ${r.moved} وحُذفت ${r.removed}.`,
  noteMaintenance: (r) => `أُبلغ عن ${r.reported} عطل، أُصلح منها ${r.resolved}، وتجاوز ${r.late} الموعد المستهدف، وأُعيد فتح ${r.reopened}. أُصلح نصفها خلال ${r.medianHours ?? '—'} ساعة.`,
  noteOperations: 'الإنذارات التي ظهرت أول مرة خلال الفترة، في المجالات التي يعمل عليها دورك.',
  noteTargets: 'المواعيد المستهدفة: الطارئ 4 ساعات، العالي 24 ساعة، المتوسط 3 أيام، المنخفض 7 أيام.',
  roomsTable: 'القاعات', byCourse: 'حسب المقرر', byWeek: 'حسب الأسبوع', byDay: 'حسب اليوم', byInstructor: 'العبء التدريسي', cancellations: 'المحاضرات الملغاة', conflicts: 'حجوزات مزدوجة مرفوضة', requests: 'طلبات القاعات',
  byBuilding: 'حسب المبنى', byCategory: 'حسب النوع', byPriority: 'حسب الأولوية', technicians: 'الفنيون', recurring: 'أعطال متكررة', overdue: 'متأخرة الآن', alarms: 'الإنذارات',
  building: 'المبنى', room: 'القاعة', kind: 'النوع', capacity: 'المقاعد', hours: 'ساعات محجوزة', timePercent: 'الوقت المحجوز %', held: 'محاضرات عُقدت', averagePresent: 'متوسط الحضور', peakPresent: 'الذروة', seatFill: 'المقاعد المشغولة %', verdict: 'ملاحظة',
  course: 'المقرر', title: 'العنوان', enrolled: 'المسجلون', present: 'في الموعد', late: 'متأخر', absent: 'غائب', percent: 'الحضور %', week: 'أسبوع يبدأ', day: 'اليوم', classes: 'المحاضرات', meetings: 'المواعيد', teachingHours: 'الساعات', instructor: 'المحاضر',
  date: 'التاريخ', time: 'الوقت', reason: 'السبب', count: 'العدد', status: 'الحالة', averagePriority: 'متوسط الأولوية', averageHours: 'متوسط الساعات', reported: 'البلاغات', resolved: 'أُصلح', overTarget: 'تجاوز الموعد',
  category: 'النوع', priority: 'الأولوية', technician: 'الفني', trade: 'التخصص', open: 'مفتوح', overdueCol: 'متأخر', item: 'الشيء', reference: 'الرقم', due: 'الموعد',
  alarm: 'الإنذار', field: 'المجال', raised: 'ظهر', serious: 'عالٍ أو حرج', escalated: 'صُعّد', ack: 'متوسط دقائق الاستجابة', solve: 'متوسط دقائق الحل',
  underused: 'قليلة الاستخدام', crowded: 'مزدحمة', normal: 'عادية', unavailable: 'خارج الخدمة', classroom: 'قاعة', laboratory: 'معمل', none: 'لا أحد بعد',
  request: { pending: 'بانتظار المراجعة', approved: 'مقبول', rejected: 'مرفوض', cancelled: 'مسحوب', alternative_offered: 'عُرضت قاعة أخرى' },
};

export function operationsDoc(type: OperationsType, data: Record<string, unknown>, lang: ReportLang, viewer: Role): { title: string; notes: string[]; tables: Table[] } {
  const m = lang === 'ar' ? AR : EN;
  const rows = (k: string) => (data[k] as Row[] | undefined) ?? [];
  const totals = (data.totals as Row | undefined) ?? {};
  const local = (r: Row, key: string) => (lang === 'ar' && r[`${key}Ar`] ? r[`${key}Ar`] : r[key]);
  const label = (map: { en: Record<string, string>; ar: Record<string, string> }, v: unknown) => map[lang][String(v)] ?? String(v ?? '');
  const day = (iso: unknown) => {
    const d = new Date(String(iso).length === 10 ? `${String(iso)}T00:00:00Z` : String(iso));
    return lang === 'ar' ? d.toLocaleDateString('ar-EG-u-nu-latn', { dateStyle: 'medium', timeZone: 'UTC' }) : d.toISOString().slice(0, 10);
  };
  const num = (key: string, text: string) => ({ key, label: text, align: 'right' as const });
  const col = (key: string, text: string) => ({ key, label: text });
  const counts = [num('reported', m.reported), num('resolved', m.resolved), num('late', m.overTarget), num('averageHours', m.averageHours)];

  if (type === 'rooms')
    return {
      title: m.rooms, notes: [m.noteRooms],
      tables: [{
        title: m.roomsTable,
        columns: [col('room', m.room), col('kind', m.kind), num('capacity', m.capacity), num('timePercent', m.timePercent), num('classesHeld', m.held), num('averagePresent', m.averagePresent), num('seatFillPercent', m.seatFill), col('verdict', m.verdict)],
        rows: rows('rooms').map((r) => ({
          ...r, room: `${r.building as string} ${local(r, 'name') as string}`, kind: r.kind === 'laboratory' ? m.laboratory : m.classroom,
          verdict: r.status !== 'available' ? m.unavailable : r.crowded ? m.crowded : r.underused ? m.underused : m.normal,
        })),
      }],
    };
  if (type === 'attendance') {
    const share = [num('held', m.held), num('present', m.present), num('late', m.late), num('absent', m.absent), num('percent', m.percent)];
    return {
      title: m.attendance, notes: [m.noteAttendance(Number(data.lateAfterMinutes ?? 15)), m.noteCorrections(Number(data.corrections ?? 0))],
      tables: [
        { title: m.byCourse, columns: [col('code', m.course), col('title', m.title), num('enrolled', m.enrolled), ...share], rows: rows('courses').map((r) => ({ ...r, title: local(r, 'title') })) },
        { title: m.byWeek, columns: [col('week', m.week), ...share], rows: rows('weeks').map((r) => ({ ...r, week: day(r.week) })) },
      ],
    };
  }
  if (type === 'timetable')
    return {
      title: m.timetable, notes: [m.noteTimetable(totals)],
      tables: [
        { title: m.byDay, columns: [col('day', m.day), num('classes', m.classes), num('meetings', m.meetings), num('hours', m.teachingHours)], rows: rows('byDay').map((r) => ({ ...r, day: label(WEEKDAY_LABELS, r.weekday) })) },
        { title: m.byInstructor, columns: [col('fullName', m.instructor), num('classes', m.classes), num('meetings', m.meetings), num('hours', m.teachingHours)], rows: rows('byInstructor').map((r) => ({ ...r, fullName: local(r, 'fullName') })) },
        { title: m.cancellations, columns: [col('date', m.date), col('time', m.time), col('course', m.course), col('room', m.room), col('reason', m.reason)], rows: rows('cancellations').map((r) => ({ ...r, date: day(r.date), time: `${r.startTime as string}–${r.endTime as string}`, room: local(r, 'room') })) },
        { title: m.conflicts, columns: [col('room', m.room), num('count', m.count)], rows: rows('conflicts').map((r) => ({ ...r, room: local(r, 'room') })) },
        { title: m.requests, columns: [col('status', m.status), num('count', m.count), num('averagePriority', m.averagePriority), num('averageHours', m.averageHours)], rows: rows('requests').map((r) => ({ ...r, status: m.request[String(r.status)] ?? r.status })) },
      ],
    };
  if (type === 'maintenance')
    return {
      title: m.maintenance, notes: [m.noteMaintenance(totals), m.noteTargets],
      tables: [
        { title: m.byBuilding, columns: [col('building', m.building), ...counts], rows: rows('byBuilding').map((r) => ({ ...r, building: `${r.code as string} · ${local(r, 'name') as string}` })) },
        { title: m.byCategory, columns: [col('category', m.category), ...counts], rows: rows('byCategory').map((r) => ({ ...r, category: label(MAINTENANCE_CATEGORY_LABELS, r.category) })) },
        { title: m.byPriority, columns: [col('priority', m.priority), ...counts], rows: rows('byPriority').map((r) => ({ ...r, priority: label(MAINTENANCE_PRIORITY_LABELS, r.priority) })) },
        { title: m.technicians, columns: [col('fullName', m.technician), col('trade', m.trade), num('open', m.open), num('overdue', m.overdueCol), num('resolved', m.resolved), num('averageHours', m.averageHours)], rows: rows('technicians').map((r) => ({ ...r, fullName: local(r, 'fullName'), trade: label(MAINTENANCE_CATEGORY_LABELS, r.trade) })) },
        { title: m.recurring, columns: [col('room', m.room), col('item', m.item), num('n', m.count)], rows: rows('recurring').map((r) => ({ ...r, room: `${r.buildingCode as string} ${local(r, 'spaceName') as string}`, item: local(r, 'equipmentName') ?? label(MAINTENANCE_CATEGORY_LABELS, r.category) })) },
        { title: m.overdue, columns: [col('reference', m.reference), col('title', m.title), col('room', m.room), col('priority', m.priority), col('status', m.status), col('technician', m.technician), col('due', m.due)],
          rows: rows('overdue').map((r) => ({ ...r, room: `${r.buildingCode as string} ${local(r, 'spaceName') as string}`, priority: label(MAINTENANCE_PRIORITY_LABELS, r.priority), status: label(MAINTENANCE_STATUS_LABELS, r.status), technician: r.technician ? local(r.technician as Row, 'fullName') : m.none, due: day(r.dueAt) })) },
      ],
    };
  // The reader's own fields only, even when an administrator made the report.
  const mine = alarmCategoriesFor(viewer) as readonly string[];
  return {
    title: m.operations, notes: [m.noteOperations],
    tables: [{
      title: m.alarms,
      columns: [col('alarm', m.alarm), col('field', m.field), num('raised', m.raised), num('serious', m.serious), num('resolved', m.resolved), num('escalated', m.escalated), num('acknowledgeMinutes', m.ack), num('resolveMinutes', m.solve)],
      rows: rows('items').filter((r) => mine.includes(String(r.category))).map((r) => ({ ...r, alarm: label(ALARM_TYPE_LABELS, r.type), field: label(ALARM_CATEGORY_LABELS, r.category) })),
    }],
  };
}
