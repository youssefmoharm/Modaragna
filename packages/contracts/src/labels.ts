/** Names of fixed values in both languages, shared by the app and the reports so they never disagree. */
import type { AlarmCategory, AlarmEventType, AlarmSeverity, AlarmStatus } from './alarms.js';
import type { MaintenanceCategory, MaintenancePriority, MaintenanceStatus } from './maintenance.js';

type Both<K extends string> = Record<'en' | 'ar', Record<K, string>>;

export const MAINTENANCE_CATEGORY_LABELS: Both<MaintenanceCategory> = {
  en: { electrical: 'Electrical', air_conditioning: 'Air conditioning', furniture: 'Furniture', classroom_equipment: 'Classroom equipment', network: 'Network', plumbing: 'Plumbing', lab_equipment: 'Laboratory equipment', general: 'General' },
  ar: { electrical: 'كهرباء', air_conditioning: 'تكييف', furniture: 'أثاث', classroom_equipment: 'أجهزة القاعات', network: 'شبكة', plumbing: 'سباكة', lab_equipment: 'أجهزة المعامل', general: 'عام' },
};
export const MAINTENANCE_PRIORITY_LABELS: Both<MaintenancePriority> = {
  en: { low: 'Low', medium: 'Medium', high: 'High', emergency: 'Emergency' },
  ar: { low: 'منخفضة', medium: 'متوسطة', high: 'عالية', emergency: 'طارئة' },
};
export const MAINTENANCE_STATUS_LABELS: Both<MaintenanceStatus> = {
  en: { reported: 'Reported', reviewed: 'Reviewed', assigned: 'Assigned', in_progress: 'In progress', resolved: 'Resolved', closed: 'Closed' },
  ar: { reported: 'تم الإبلاغ', reviewed: 'تمت المراجعة', assigned: 'أُسند', in_progress: 'جارٍ الإصلاح', resolved: 'تم الإصلاح', closed: 'مغلق' },
};
export const ALARM_SEVERITY_LABELS: Both<AlarmSeverity> = {
  en: { low: 'Low', medium: 'Medium', high: 'High', critical: 'Critical' },
  ar: { low: 'منخفض', medium: 'متوسط', high: 'عالٍ', critical: 'حرج' },
};
export const ALARM_STATUS_LABELS: Both<AlarmStatus> = {
  en: { detected: 'Detected', active: 'Active', acknowledged: 'Acknowledged', investigating: 'Investigating', resolved: 'Resolved', closed: 'Closed' },
  ar: { detected: 'رُصد', active: 'نشط', acknowledged: 'تم الاطلاع', investigating: 'قيد الفحص', resolved: 'تم الحل', closed: 'مغلق' },
};
export const ALARM_CATEGORY_LABELS: Both<AlarmCategory> = {
  en: { timetable: 'Timetable', room: 'Rooms', occupancy: 'Occupancy', maintenance: 'Maintenance', lab_access: 'Laboratory access', system: 'System' },
  ar: { timetable: 'الجدول', room: 'القاعات', occupancy: 'الإشغال', maintenance: 'الصيانة', lab_access: 'دخول المعامل', system: 'النظام' },
};
export const ALARM_TYPE_LABELS: Both<AlarmEventType> = {
  en: {
    'timetable.session_changed': 'Class moved',
    'timetable.session_cancelled': 'Class cancelled',
    'timetable.room_unavailable': 'Classes in a room that is out of use',
    'timetable.over_capacity': 'More people than seats in a class',
    'room.booking_conflicts': 'Repeated booking conflicts',
    'room.unauthorised_request': 'Room requested without permission',
    'occupancy.over_threshold': 'Area near or over its limit',
    'occupancy.unusual': 'Unusual number of people',
    'occupancy.sensor_offline': 'Camera or counter offline',
    'maintenance.urgent': 'High-priority fault',
    'maintenance.overdue': 'Repair overdue',
    'maintenance.repeat_fault': 'Same fault again',
    'lab.incident': 'Refused laboratory entry',
    'lab.grant_expiring': 'Laboratory access ending soon',
    'system.service_down': 'Service not answering',
    'system.events_stuck': 'Events that could not be delivered',
    'system.email_failing': 'Email not going out',
    'system.processing_failed': 'Lecture processing failed',
  },
  ar: {
    'timetable.session_changed': 'نقل محاضرة',
    'timetable.session_cancelled': 'إلغاء محاضرة',
    'timetable.room_unavailable': 'محاضرات في قاعة خارج الخدمة',
    'timetable.over_capacity': 'الحضور أكثر من المقاعد',
    'room.booking_conflicts': 'تعارض حجز متكرر',
    'room.unauthorised_request': 'طلب قاعة دون صلاحية',
    'occupancy.over_threshold': 'منطقة قاربت حدها أو تجاوزته',
    'occupancy.unusual': 'عدد أشخاص غير معتاد',
    'occupancy.sensor_offline': 'كاميرا أو عداد غير متصل',
    'maintenance.urgent': 'عطل عالي الأولوية',
    'maintenance.overdue': 'إصلاح متأخر',
    'maintenance.repeat_fault': 'العطل نفسه مرة أخرى',
    'lab.incident': 'رفض دخول معمل',
    'lab.grant_expiring': 'صلاحية معمل تنتهي قريبًا',
    'system.service_down': 'خدمة لا تستجيب',
    'system.events_stuck': 'أحداث تعذّر تسليمها',
    'system.email_failing': 'تعذّر إرسال البريد',
    'system.processing_failed': 'فشل معالجة محاضرة',
  },
};
export const WEEKDAY_LABELS: Both<'sat' | 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri'> = {
  en: { sat: 'Saturday', sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday' },
  ar: { sat: 'السبت', sun: 'الأحد', mon: 'الاثنين', tue: 'الثلاثاء', wed: 'الأربعاء', thu: 'الخميس', fri: 'الجمعة' },
};
