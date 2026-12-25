const en = {
  theme: {
    title: 'Appearance',
    lead: 'Choose light or dark, or follow your device.',
    light: 'Light',
    dark: 'Dark',
    system: 'Device',
    toDark: 'Switch to dark mode',
    toLight: 'Switch to light mode',
  },
  palette: {
    open: 'Search',
    title: 'Go to',
    placeholder: 'Search pages, rooms, courses, people…',
    empty: 'Nothing matches “{query}”.',
    loading: 'Searching…',
    pages: 'Pages',
    rooms: 'Rooms',
    courses: 'Courses',
    people: 'People',
    hint: 'Use the arrow keys to move and Enter to open.',
    roomIn: '{building}, floor {floor}',
  },
  toast: {
    region: 'New alerts',
    dismiss: 'Dismiss',
    view: 'View',
    more: '{count} more new alerts',
  },
  loading: {
    page: 'Loading this page',
  },
  home: {
    nextClass: 'Your next class',
    nowOn: 'On now',
    until: 'Until {time}',
    today: 'Today',
    tomorrow: 'Tomorrow',
    week: 'Your week',
    noClasses: 'You have no classes on the timetable.',
    hello: 'Hello, {name}',
    seats: '{present} of {enrolled} students present',
  },
  model: {
    lead: 'Lit windows show how full each floor is.',
    list: 'Buildings',
  },
};

const ar: typeof en = {
  theme: {
    title: 'المظهر',
    lead: 'اختر الوضع الفاتح أو الداكن، أو اتبع إعداد جهازك.',
    light: 'فاتح',
    dark: 'داكن',
    system: 'حسب الجهاز',
    toDark: 'التبديل إلى الوضع الداكن',
    toLight: 'التبديل إلى الوضع الفاتح',
  },
  palette: {
    open: 'بحث',
    title: 'انتقل إلى',
    placeholder: 'ابحث عن صفحة أو قاعة أو مقرر أو شخص…',
    empty: 'لا توجد نتائج لـ «{query}».',
    loading: 'جارٍ البحث…',
    pages: 'الصفحات',
    rooms: 'القاعات',
    courses: 'المقررات',
    people: 'الأشخاص',
    hint: 'استخدم مفاتيح الأسهم للتنقل ومفتاح الإدخال للفتح.',
    roomIn: '{building}، الطابق {floor}',
  },
  toast: {
    region: 'تنبيهات جديدة',
    dismiss: 'إغلاق',
    view: 'عرض',
    more: '{count} تنبيهات جديدة أخرى',
  },
  loading: {
    page: 'جارٍ تحميل الصفحة',
  },
  home: {
    nextClass: 'محاضرتك القادمة',
    nowOn: 'جارية الآن',
    until: 'حتى {time}',
    today: 'اليوم',
    tomorrow: 'غدًا',
    week: 'أسبوعك',
    noClasses: 'لا توجد لديك محاضرات في الجدول.',
    hello: 'مرحبًا، {name}',
    seats: 'حضر {present} من {enrolled} طالبًا',
  },
  model: {
    lead: 'النوافذ المضيئة توضح مدى امتلاء كل طابق.',
    list: 'المباني',
  },
};

export const ux = { en, ar };
