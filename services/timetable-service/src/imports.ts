import { importRequest, missingColumns, parseCsv, WEEKDAYS, type CsvRow, type ImportError, type ImportResult } from '@modaragna/contracts';
import { badRequest, type Db, type ServiceContext } from '@modaragna/service-kit';
import { buildingOpen } from './schedule.js';
import { toMin } from './time.js';

type Course = { id: string; code: string; term: string; instructors: { id: string; email: string }[] };
type Room = { id: string; name: string; kind: string; buildingCode: string } & Parameters<typeof buildingOpen>[0];
export type SessionRow = { id: string; courseId: string; instructorId: string; roomId: string; weekday: string; startMin: number; endMin: number };

/** "Sunday", "sun" or "SUN" as the campus weekday; Arabic day names work too. */
const ARABIC_DAYS: Record<string, string> = {
  السبت: 'sat', الأحد: 'sun', الاحد: 'sun', الاثنين: 'mon', الإثنين: 'mon', الثلاثاء: 'tue', الأربعاء: 'wed', الاربعاء: 'wed', الخميس: 'thu', الجمعة: 'fri',
};
const FULL_DAYS = ['saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
export function readDay(v: string): string | null {
  const d = v.trim().toLowerCase();
  if ((WEEKDAYS as readonly string[]).includes(d)) return d;
  return FULL_DAYS.includes(d) ? d.slice(0, 3) : (ARABIC_DAYS[v.trim()] ?? null);
}

/** A time as spreadsheets write it: 9:00, 09:00, 09:00:00 or 1:30 PM. Returns minutes after midnight. */
export function readTime(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::00)?\s*(am|pm)?$/i.exec(v.trim());
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3].toLowerCase() === 'pm' ? 12 : 0);
  }
  return h > 23 || Number(m[2]) > 59 ? null : toMin(`${String(h).padStart(2, '0')}:${m[2]}`);
}

/** Thrown to undo a preview: the database checked every row, and nothing is kept. */
class Preview extends Error {
  constructor(readonly result: ImportResult) {
    super('preview');
  }
}

/**
 * The weekly timetable from a file, one row per weekly class. A class that is already there is left
 * alone and nothing is ever removed, so the same file can be imported again. The database's own clash
 * rules judge every row, in the preview too: the preview inserts the rows and then undoes them.
 */
export function timetableImportRoutes(ctx: ServiceContext, deps: { pushToAttendance: (s: SessionRow) => Promise<unknown> }) {
  const { app, sql, call } = ctx;

  app.post('/imports/timetable', { bodyLimit: 5 * 1024 * 1024, preHandler: ctx.requirePermission('timetable.manage') }, async (req): Promise<ImportResult> => {
    const me = ctx.user(req);
    const body = ctx.parse(importRequest, req.body);
    const t = parseCsv(body.csv);
    if (t.problem) throw badRequest(t.problem, 'The file could not be read.');
    const missing = missingColumns('timetable', t.columns);
    if (missing.length) throw badRequest('missing_columns', `The file has no column named ${missing.join(', ')}.`, { columns: missing.join(', ') });

    const [{ items: courses }, { items: spaces }] = await Promise.all([
      call<{ items: Course[] }>('user', '/internal/courses/teaching'),
      call<{ items: Room[] }>('campus', '/internal/spaces'),
    ]);
    const byCode = new Map<string, Course[]>();
    for (const c of courses) byCode.set(c.code.toUpperCase(), [...(byCode.get(c.code.toUpperCase()) ?? []), c]);
    const rooms = new Map(spaces.map((s) => [`${s.buildingCode.toUpperCase()}\n${s.name.toLowerCase()}`, s]));
    const added: SessionRow[] = [];
    const kept: SessionRow[] = [];

    const work = async (tx: Db): Promise<ImportResult> => {
      await tx`select pg_advisory_xact_lock(hashtext('timetable.import'))`;
      const errors: ImportError[] = [];
      const reject = (r: CsvRow, value: string | undefined, reason: string) => void errors.push({ line: r.line, value: (value ?? '').slice(0, 80), reason });
      const keyOf = (s: Omit<SessionRow, 'id'>) => [s.courseId, s.instructorId, s.roomId, s.weekday, s.startMin, s.endMin].join('|');
      const existing = new Map(((await tx`select * from sessions`) as unknown as SessionRow[]).map((s) => [keyOf(s), s]));
      const inFile = new Set<string>();
      let unchanged = 0;

      for (const r of t.rows) {
        const v = r.values;
        const matches = (byCode.get(v.course_code!.toUpperCase()) ?? []).filter((c) => !v.term || c.term.toLowerCase() === v.term.toLowerCase());
        if (!matches.length) { reject(r, v.course_code, 'unknown_course'); continue; }
        if (matches.length > 1) { reject(r, v.course_code, 'course_needs_term'); continue; }
        const course = matches[0]!;
        const room = rooms.get(`${v.building_code!.toUpperCase()}\n${v.room!.toLowerCase()}`);
        if (!room) { reject(r, `${v.building_code} ${v.room}`, 'unknown_room'); continue; }
        if (room.kind === 'shared_area') { reject(r, v.room, 'not_teaching_room'); continue; }
        const weekday = readDay(v.day!);
        if (!weekday) { reject(r, v.day, 'invalid_day'); continue; }
        const startMin = readTime(v.start_time!);
        const endMin = readTime(v.end_time!);
        if (startMin === null || endMin === null || startMin >= endMin) { reject(r, `${v.start_time}–${v.end_time}`, 'invalid_time'); continue; }
        if (!buildingOpen(room, { weekday, startMin, endMin })) { reject(r, `${v.building_code} ${v.start_time}–${v.end_time}`, 'building_closed'); continue; }
        const wanted = v.instructor_email?.toLowerCase();
        const instructor = wanted ? course.instructors.find((i) => i.email.toLowerCase() === wanted) : course.instructors.length === 1 ? course.instructors[0] : undefined;
        if (!instructor) { reject(r, v.instructor_email || v.course_code, wanted ? 'instructor_not_assigned' : 'needs_instructor'); continue; }

        const s = { courseId: course.id, instructorId: instructor.id, roomId: room.id, weekday, startMin, endMin };
        const key = keyOf(s);
        if (inFile.has(key)) { reject(r, v.course_code, 'duplicate_row'); continue; }
        inFile.add(key);
        const there = existing.get(key);
        if (there) { unchanged++; kept.push(there); continue; }
        try {
          const row = await (tx as unknown as { savepoint: <T>(fn: (sp: Db) => Promise<T>) => Promise<T> }).savepoint(async (sp) => {
            const [x] = (await sp`
              insert into sessions (course_id, instructor_id, room_id, weekday, start_min, end_min)
              values (${s.courseId}, ${s.instructorId}, ${s.roomId}, ${s.weekday}, ${s.startMin}, ${s.endMin}) returning *`) as unknown as [SessionRow];
            await sp`insert into changes (session_id, after, changed_by, source) values (${x.id}, ${sql.json(x as never)}, ${me.userId}, 'create')`;
            return x;
          });
          added.push(row);
        } catch (err) {
          const e = err as { code?: string; constraint_name?: string };
          if (e.code !== '23P01') throw err;
          const reason = e.constraint_name === 'no_instructor_clash' ? 'instructor_clash' : e.constraint_name === 'no_room_clash' ? 'room_clash' : 'booking_clash';
          reject(r, `${v.course_code} ${v.day} ${v.start_time}`, reason);
        }
      }
      const result = { applied: body.apply, rows: t.rows.length, counts: { create: added.length, unchanged }, errors };
      if (!body.apply) throw new Preview(result);
      return result;
    };

    let result: ImportResult;
    try {
      result = (await sql.begin((tx) => work(tx as unknown as Db))) as ImportResult;
    } catch (err) {
      if (err instanceof Preview) return err.result;
      throw err;
    }
    // Attendance needs every class. Those already there are sent again, so importing the file once more repairs
    // anything Attendance missed. A few at a time, so a full timetable does not flood it.
    const send = [...added, ...kept];
    for (let i = 0; i < send.length; i += 10) await Promise.all(send.slice(i, i + 10).map(deps.pushToAttendance));
    await call('user', '/internal/audit', {
      body: { userId: me.userId, action: 'timetable_imported', result: 'success', detail: { ...result.counts, rejected: result.errors.length }, ip: req.ip },
    }).catch(() => {});
    return result;
  });
}
