/** Demo campus. Every name here is invented for the demo. */
export const PASSWORD = 'Modaragna-2026';

/** Departments. Buildings without one (library, student center, administration) are shared by everyone. */
export const DEPARTMENTS = [
  { code: 'CSE', name: 'Computer and Systems Engineering', nameAr: 'هندسة الحاسبات والنظم', buildings: ['ENG'] },
  { code: 'SCI', name: 'Basic Sciences', nameAr: 'العلوم الأساسية', buildings: ['SCI'] },
] as const;

export const STAFF = [
  { key: 'it', email: 'it@modaragna.edu', fullName: 'Nour Hassan', fullNameAr: 'نور حسن', role: 'it_administrator' },
  { key: 'admin', email: 'admin@modaragna.edu', fullName: 'Mariam Fawzy', fullNameAr: 'مريم فوزي', role: 'administrator' },
  { key: 'facility', email: 'facility@modaragna.edu', fullName: 'Tarek Mansour', fullNameAr: 'طارق منصور', role: 'facility_manager' },
  { key: 'hana', email: 'hana.mostafa@modaragna.edu', fullName: 'Dr. Hana Mostafa', fullNameAr: 'د. هنا مصطفى', role: 'instructor' },
  { key: 'karim', email: 'karim.adel@modaragna.edu', fullName: 'Dr. Karim Adel', fullNameAr: 'د. كريم عادل', role: 'instructor' },
  { key: 'laila', email: 'laila.samir@modaragna.edu', fullName: 'Dr. Laila Samir', fullNameAr: 'د. ليلى سمير', role: 'instructor' },
  { key: 'omar', email: 'omar.fathy@modaragna.edu', fullName: 'Dr. Omar Fathy', fullNameAr: 'د. عمر فتحي', role: 'instructor' },
  { key: 'mohamed', email: 'mohamed.reda@modaragna.edu', fullName: 'Eng. Mohamed Reda', fullNameAr: 'م. محمد رضا', role: 'teaching_assistant' },
  { key: 'aya', email: 'aya.tarek@modaragna.edu', fullName: 'Aya Tarek', fullNameAr: 'آية طارق', role: 'teaching_assistant' },
] as const;

/** Which department each staff member belongs to; the rest have none. Students 0 to 29 are CSE, 30 to 39 SCI. */
export const STAFF_DEPARTMENT: Record<string, string> = { hana: 'CSE', karim: 'CSE', laila: 'CSE', mohamed: 'CSE', omar: 'SCI', aya: 'SCI' };
export const studentDepartment = (i: number) => (i < 30 ? 'CSE' : 'SCI');

export const EQUIPMENT = [
  { code: 'projector', name: 'Projector', nameAr: 'جهاز عرض' },
  { code: 'smart_board', name: 'Smart board', nameAr: 'سبورة ذكية' },
  { code: 'microphone', name: 'Microphone system', nameAr: 'نظام ميكروفونات' },
  { code: 'workstation', name: 'Computer workstation', nameAr: 'محطة حاسب' },
  { code: 'network_rack', name: 'Network equipment rack', nameAr: 'خزانة معدات شبكات' },
] as const;

/** Equipment per room, and the labs that only their department may use. */
export const ROOM_EQUIPMENT: Record<string, [string, number][]> = {
  E101: [['projector', 1], ['smart_board', 1]],
  E102: [['projector', 1]],
  'Hall E201': [['projector', 2], ['microphone', 1]],
  'Networks Lab E301': [['projector', 1], ['workstation', 30], ['network_rack', 4]],
  S110: [['projector', 1]],
  S120: [['projector', 1], ['smart_board', 1], ['microphone', 1]],
  'Computing Lab S210': [['projector', 1], ['workstation', 40]],
  'Seminar Room L301': [['smart_board', 1]],
};
export const RESTRICTED_LABS = ['Networks Lab E301', 'Computing Lab S210'];
/** One room starts unavailable, so the state can be seen in the demo. */
export const UNAVAILABLE_ROOM = { name: 'Seminar Room L301', reason: 'Air conditioning repair' };

export const TA_ASSIGNMENTS: [string, string][] = [['CSE471', 'mohamed'], ['CSE352', 'mohamed'], ['MTH201', 'aya']];

const FIRST = [
  ['Ahmed', 'أحمد'], ['Salma', 'سلمى'], ['Youssef', 'يوسف'], ['Farida', 'فريدة'], ['Omar', 'عمر'], ['Nada', 'ندى'], ['Mostafa', 'مصطفى'],
  ['Habiba', 'حبيبة'], ['Ali', 'علي'], ['Malak', 'ملك'], ['Khaled', 'خالد'], ['Rana', 'رنا'], ['Hassan', 'حسن'], ['Jana', 'جنى'],
  ['Mahmoud', 'محمود'], ['Laila', 'ليلى'], ['Seif', 'سيف'], ['Menna', 'منة'], ['Ibrahim', 'إبراهيم'], ['Hana', 'هنا'],
] as const;
const LAST = [['Ali', 'علي'], ['Saad', 'سعد'], ['Gamal', 'جمال'], ['Nabil', 'نبيل'], ['Fouad', 'فؤاد'], ['Ezzat', 'عزت'], ['Ramzy', 'رمزي'], ['Kamel', 'كامل']] as const;

export const STUDENTS = Array.from({ length: 40 }, (_, i) => {
  const f = FIRST[i % FIRST.length]!;
  const l = LAST[(i * 3 + Math.floor(i / FIRST.length)) % LAST.length]!;
  return {
    key: `s${i}`,
    email: `${f[0].toLowerCase()}.${l[0].toLowerCase()}${i >= 20 ? i : ''}@modaragna.edu`,
    fullName: `${f[0]} ${l[0]}`,
    fullNameAr: `${f[1]} ${l[1]}`,
    role: 'student' as const,
    studentNumber: `2023${String(1001 + i)}`,
  };
});

/**
 * The five places on the campus site plan that have sample rooms. The names and positions are the plan's;
 * the rooms, timetable and counts inside them are sample data. The map knows the rest of the campus from the
 * plan itself (frontend/src/components/map/site.ts) and links a record to its place by code.
 */
export const BUILDINGS = [
  { code: 'ENG', name: 'Faculty of Engineering 1', nameAr: 'كلية الهندسة 1', latitude: 30.0262, longitude: 31.2105, planX: 149, planY: 305, planW: 53, planH: 120 },
  { code: 'LIB', name: 'Central Library', nameAr: 'المكتبة المركزية', latitude: 30.0271, longitude: 31.2122, planX: 446, planY: 299, planW: 74, planH: 77 },
  { code: 'SCI', name: 'Faculty of Sciences', nameAr: 'كلية العلوم', latitude: 30.0249, longitude: 31.2098, planX: 562, planY: 377, planW: 110, planH: 106 },
  { code: 'STU', name: 'Students Facilities', nameAr: 'مرافق الطلاب', latitude: 30.0252, longitude: 31.2125, planX: 522, planY: 310, planW: 36, planH: 62 },
  { code: 'ADM', name: 'University Management', nameAr: 'إدارة الجامعة', latitude: 30.0240, longitude: 31.2140, planX: 358, planY: 216, planW: 96, planH: 84 },
] as const;

type SpaceDef = { b: string; name: string; nameAr: string; kind: 'shared_area' | 'classroom' | 'laboratory'; areaType?: string; floor: number; capacity: number; camera?: 'occupancy' | 'attendance'; historyDays?: number };
export const SPACES: SpaceDef[] = [
  { b: 'ENG', name: 'Main Entrance', nameAr: 'المدخل الرئيسي', kind: 'shared_area', areaType: 'entrance', floor: 0, capacity: 80, camera: 'occupancy' },
  { b: 'ENG', name: 'Ground Corridor', nameAr: 'ممر الدور الأرضي', kind: 'shared_area', areaType: 'corridor', floor: 0, capacity: 60, camera: 'occupancy' },
  { b: 'ENG', name: 'Study Lounge', nameAr: 'استراحة المذاكرة', kind: 'shared_area', areaType: 'lounge', floor: 2, capacity: 70, camera: 'occupancy' },
  { b: 'LIB', name: 'Reading Hall', nameAr: 'قاعة القراءة', kind: 'shared_area', areaType: 'library', floor: 1, capacity: 220, camera: 'occupancy' },
  { b: 'LIB', name: 'Quiet Study Floor', nameAr: 'دور المذاكرة الهادئة', kind: 'shared_area', areaType: 'library', floor: 2, capacity: 120, camera: 'occupancy' },
  { b: 'LIB', name: 'Library Entrance', nameAr: 'مدخل المكتبة', kind: 'shared_area', areaType: 'entrance', floor: 0, capacity: 50, camera: 'occupancy' },
  { b: 'SCI', name: 'Atrium', nameAr: 'البهو', kind: 'shared_area', areaType: 'lounge', floor: 0, capacity: 90, camera: 'occupancy' },
  { b: 'SCI', name: 'Lab Corridor', nameAr: 'ممر المعامل', kind: 'shared_area', areaType: 'corridor', floor: 2, capacity: 60, camera: 'occupancy' },
  { b: 'STU', name: 'Cafeteria', nameAr: 'الكافتيريا', kind: 'shared_area', areaType: 'cafeteria', floor: 0, capacity: 260, camera: 'occupancy' },
  { b: 'STU', name: 'Food Court Terrace', nameAr: 'تراس المطاعم', kind: 'shared_area', areaType: 'cafeteria', floor: 1, capacity: 120, camera: 'occupancy', historyDays: 9 },
  { b: 'STU', name: 'Student Lounge', nameAr: 'استراحة الطلاب', kind: 'shared_area', areaType: 'lounge', floor: 1, capacity: 100, camera: 'occupancy' },
  { b: 'ADM', name: 'Registration Waiting Area', nameAr: 'انتظار التسجيل', kind: 'shared_area', areaType: 'waiting_area', floor: 0, capacity: 60, camera: 'occupancy', historyDays: 6 },
  { b: 'ADM', name: 'Lobby', nameAr: 'الردهة', kind: 'shared_area', areaType: 'entrance', floor: 0, capacity: 40, camera: 'occupancy' },
  { b: 'ENG', name: 'E101', nameAr: 'قاعة E101', kind: 'classroom', floor: 1, capacity: 60, camera: 'attendance' },
  { b: 'ENG', name: 'E102', nameAr: 'قاعة E102', kind: 'classroom', floor: 1, capacity: 40 },
  { b: 'ENG', name: 'Hall E201', nameAr: 'مدرج E201', kind: 'classroom', floor: 2, capacity: 120, camera: 'attendance' },
  { b: 'ENG', name: 'Networks Lab E301', nameAr: 'معمل الشبكات E301', kind: 'laboratory', floor: 3, capacity: 30, camera: 'attendance' },
  { b: 'SCI', name: 'S110', nameAr: 'قاعة S110', kind: 'classroom', floor: 1, capacity: 50 },
  { b: 'SCI', name: 'S120', nameAr: 'قاعة S120', kind: 'classroom', floor: 1, capacity: 80, camera: 'attendance' },
  { b: 'SCI', name: 'Computing Lab S210', nameAr: 'معمل الحاسب S210', kind: 'laboratory', floor: 2, capacity: 40 },
  { b: 'LIB', name: 'Seminar Room L301', nameAr: 'قاعة الندوات L301', kind: 'classroom', floor: 3, capacity: 30 },
];
/** The demo starts with this camera offline, so the alert and "unavailable" states can be seen. */
export const OFFLINE_AREA = 'Lab Corridor';

export const COURSES = [
  { sisId: 'SIS-CSE471-F26', code: 'CSE471', title: 'Machine Learning', titleAr: 'تعلم الآلة', instructor: 'hana', students: [0, 32], lecture: 'Federated learning and privacy' },
  { sisId: 'SIS-CSE352-F26', code: 'CSE352', title: 'Computer Networks', titleAr: 'شبكات الحاسب', instructor: 'karim', students: [6, 36], lecture: 'TCP congestion control' },
  { sisId: 'SIS-CSE331-F26', code: 'CSE331', title: 'Software Engineering', titleAr: 'هندسة البرمجيات', instructor: 'laila', students: [12, 40], lecture: 'Requirements and user stories' },
  { sisId: 'SIS-MTH201-F26', code: 'MTH201', title: 'Linear Algebra', titleAr: 'الجبر الخطي', instructor: 'omar', students: [0, 24], lecture: 'Eigenvalues and eigenvectors' },
] as const;

export const SESSIONS = [
  { course: 'CSE471', room: 'Hall E201', weekday: 'sun', start: '10:00', end: '11:30' },
  { course: 'CSE471', room: 'E102', weekday: 'tue', start: '10:00', end: '11:30' },
  { course: 'CSE352', room: 'E101', weekday: 'mon', start: '12:00', end: '13:30' },
  { course: 'CSE352', room: 'Networks Lab E301', weekday: 'wed', start: '09:00', end: '10:30' },
  { course: 'CSE331', room: 'S120', weekday: 'sun', start: '12:00', end: '13:30' },
  { course: 'CSE331', room: 'S110', weekday: 'wed', start: '12:00', end: '13:30' },
  { course: 'MTH201', room: 'S110', weekday: 'sat', start: '10:00', end: '11:30' },
  { course: 'MTH201', room: 'E102', weekday: 'thu', start: '10:00', end: '11:30' },
] as const;
