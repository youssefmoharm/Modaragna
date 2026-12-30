import type { ReportType, Role } from '@modaragna/contracts';
import { operationsDoc, OPERATIONS_TYPES, type OperationsType } from './doc-operations.js';
import type { ReportDoc, ReportLang, Table } from './render.js';

const EN = {
  utilization: 'Utilization report',
  energy: 'Energy report',
  prediction_accuracy: 'Prediction accuracy report',
  privacy: 'Privacy report',
  period: (from: string, to: string) => `${from} to ${to}`,
  current: 'Current platform state',
  buildings: 'Buildings',
  areas: 'Shared areas',
  stored: 'Data stored by each feature',
  noteUtilization: 'Averages and peaks cover opening hours (07:00–22:00). Only shared areas are counted.',
  noteEnergy: 'Energy comes from uploaded meter readings. Occupancy is the daily average during opening hours.',
  noteAccuracy: (v: string) => `Mean absolute error of the next-hour prediction as a percentage of capacity. Across shared areas: ${v}%. Target: 15% or less.`,
  noteBreach: 'WARNING: occupancy data holds fields beyond area, time and count. Investigate immediately.',
  notePrivacy: (fields: string) => `Occupancy data holds no image and no personal identifier. Stored fields: ${fields}.`,
  building: 'Building', name: 'Name', area: 'Area', capacity: 'Capacity', sharedCapacity: 'Shared capacity', avg: 'Average', avgPercent: 'Average %', peak: 'Peak', peakPercent: 'Peak %',
  kwh: 'Energy (kWh)', readingDays: 'Days with readings', avgOccupancy: 'Avg occupancy', avgOccupancyPercent: 'Avg occupancy %',
  errorPercent: 'Average error %', samples: 'Predictions checked', feature: 'Feature', stores: 'Fields stored', personal: 'Personal data', images: 'Images',
};
const AR: typeof EN = {
  utilization: 'تقرير استخدام المساحات',
  energy: 'تقرير الطاقة',
  prediction_accuracy: 'تقرير دقة التوقع',
  privacy: 'تقرير الخصوصية',
  period: (from, to) => `من ${from} إلى ${to}`,
  current: 'الحالة الحالية للمنصة',
  buildings: 'المباني',
  areas: 'المناطق المشتركة',
  stored: 'البيانات المخزنة لكل ميزة',
  noteUtilization: 'المتوسطات والذروات تغطي ساعات العمل (07:00–22:00). تُحتسب المناطق المشتركة فقط.',
  noteEnergy: 'بيانات الطاقة مأخوذة من قراءات العدادات المرفوعة. الإشغال هو المتوسط اليومي خلال ساعات العمل.',
  noteAccuracy: (v) => `متوسط الخطأ المطلق لتوقع الساعة التالية كنسبة من السعة. في المناطق المشتركة: ${v}%. الهدف: 15% أو أقل.`,
  noteBreach: 'تحذير: بيانات الإشغال تحتوي على حقول غير المنطقة والوقت والعدد. راجع الأمر فورًا.',
  notePrivacy: (fields) => `بيانات الإشغال لا تحتوي على أي صورة أو معرّف شخصي. الحقول المخزنة: ${fields}.`,
  building: 'المبنى', name: 'الاسم', area: 'المنطقة', capacity: 'السعة', sharedCapacity: 'السعة المشتركة', avg: 'المتوسط', avgPercent: 'المتوسط %', peak: 'الذروة', peakPercent: 'الذروة %',
  kwh: 'الطاقة (ك.و.س)', readingDays: 'أيام بها قراءات', avgOccupancy: 'متوسط الإشغال', avgOccupancyPercent: 'متوسط الإشغال %',
  errorPercent: 'متوسط الخطأ %', samples: 'توقعات مُتحقق منها', feature: 'الميزة', stores: 'الحقول المخزنة', personal: 'بيانات شخصية', images: 'صور',
};

/** The privacy report is stored with English wording; these are the same phrases in Arabic. Field names stay as they are in the database. */
const PRIVACY_AR: Record<string, string> = {
  'Occupancy monitoring': 'مراقبة الإشغال',
  'Camera health': 'حالة الكاميرات',
  'Attendance (records)': 'الحضور (السجلات)',
  'Attendance (corrections)': 'الحضور (التصحيحات)',
  'Attendance (attempts)': 'الحضور (المحاولات)',
  'Lecture recordings': 'تسجيلات المحاضرات',
  'Audit log': 'سجل التدقيق',
  'course, instructor, title, date, audio/video file': 'المقرر، المحاضر، العنوان، التاريخ، ملف الصوت أو الفيديو',
  'course, instructor, title, date, audio, video or slides file': 'المقرر، المحاضر، العنوان، التاريخ، ملف الصوت أو الفيديو أو الشرائح',
  'user, email, action, result, time, IP address': 'المستخدم، البريد الإلكتروني، الإجراء، النتيجة، الوقت، عنوان IP',
  Maintenance: 'الصيانة',
  'title, description, room, reporter, technician, comments, photos of the fault': 'العنوان، الوصف، القاعة، المبلّغ، الفني، التعليقات، صور العطل',
  'Reporter and technician': 'المبلّغ والفني',
  'Photos added by the reporter or technician': 'صور يضيفها المبلّغ أو الفني',
  Yes: 'نعم',
  No: 'لا',
  'Student ID': 'رقم الطالب',
  'Instructor voice': 'صوت المحاضر',
  'No — frames are discarded after counting': 'لا، تُحذف اللقطات بعد العدّ',
  'No — camera frames are discarded after matching': 'لا، تُحذف لقطات الكاميرا بعد المطابقة',
  'Video recordings uploaded by instructors': 'تسجيلات الفيديو التي يرفعها المحاضرون',
};

type Row = Record<string, unknown>;
/** Shape of the stored report data, by type. */
export type ReportData = {
  buildings?: Row[]; areas?: Row[]; items?: Row[]; features?: Row[];
  overallAreaErrorPercent?: number | null;
  occupancyHoldsImagesOrIdentifiers?: boolean; occupancyCountColumns?: string[];
};

/** The report as titles, notes and tables in one language. The screen, the PDF and the CSV all use it. */
export function toDoc(type: ReportType, data: ReportData, from: Date | null, to: Date | null, lang: ReportLang = 'en', viewer: Role = 'administrator'): ReportDoc {
  const m = lang === 'ar' ? AR : EN;
  // Arabic dates are written out: digits joined by hyphens change order in right-to-left text.
  const day = (d: Date) => (lang === 'ar' ? d.toLocaleDateString('ar-EG-u-nu-latn', { dateStyle: 'long', timeZone: 'UTC' }) : d.toISOString().slice(0, 10));
  const names = (rows: Row[] = []) => (lang === 'ar' ? rows.map((r) => ({ ...r, name: r.nameAr || r.name, area: r.areaAr || r.area })) : rows);
  const num = (key: string, label: string) => ({ key, label, align: 'right' as const });
  const use = [num('avg', m.avg), num('avgPercent', m.avgPercent), num('peak', m.peak), num('peakPercent', m.peakPercent)];
  const subtitle = from && to ? m.period(day(from), day(to)) : m.current;
  const make = (notes: string[], tables: Table[]): ReportDoc => ({ lang, title: m[type as keyof typeof m] as string, subtitle, notes, tables });
  if (OPERATIONS_TYPES.includes(type)) return { lang, subtitle, ...operationsDoc(type as OperationsType, data as Record<string, unknown>, lang, viewer) };

  if (type === 'utilization')
    return make([m.noteUtilization], [
      { title: m.buildings, columns: [{ key: 'building', label: m.building }, { key: 'name', label: m.name }, num('capacity', m.sharedCapacity), ...use], rows: names(data.buildings) },
      { title: m.areas, columns: [{ key: 'building', label: m.building }, { key: 'area', label: m.area }, num('capacity', m.capacity), ...use], rows: names(data.areas) },
    ]);
  if (type === 'energy')
    return make([m.noteEnergy], [
      {
        title: m.buildings,
        columns: [{ key: 'code', label: m.building }, { key: 'name', label: m.name }, num('kwh', m.kwh), num('readingDays', m.readingDays), num('avgOccupancy', m.avgOccupancy), num('avgOccupancyPercent', m.avgOccupancyPercent)],
        rows: names(data.items),
      },
    ]);
  if (type === 'prediction_accuracy')
    return make([m.noteAccuracy(String(data.overallAreaErrorPercent ?? '—'))], [
      { title: m.buildings, columns: [{ key: 'building', label: m.building }, { key: 'name', label: m.name }, num('errorPercent', m.errorPercent), num('samples', m.samples)], rows: names(data.buildings) },
    ]);
  const say = (v: unknown) => (lang === 'ar' ? (PRIVACY_AR[String(v)] ?? v) : v);
  return make([data.occupancyHoldsImagesOrIdentifiers ? m.noteBreach : m.notePrivacy((data.occupancyCountColumns ?? []).join(', '))], [
    {
      title: m.stored,
      columns: [{ key: 'feature', label: m.feature }, { key: 'stores', label: m.stores }, { key: 'personal', label: m.personal }, { key: 'images', label: m.images }],
      rows: (data.features ?? []).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, say(v)]))),
    },
  ]);
}
