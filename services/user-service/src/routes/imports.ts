import { z } from 'zod';
import { cardNumber, importRequest, missingColumns, parseCsv, ROLES, universityEmail, type CsvRow, type ImportError, type ImportKind, type ImportResult } from '@modaragna/contracts';
import { badRequest, type Db, type ServiceContext } from '@modaragna/service-kit';
import { recordAudit } from '../audit.js';
import type { UserConfig } from '../config.js';

const peopleRequest = importRequest.extend({ sendWelcome: z.boolean().default(true) });
const enrolmentRequest = importRequest.extend({ replace: z.boolean().default(false) });

/** Reads the file and refuses it as a whole when it cannot be understood. */
export function readTable(kind: ImportKind, csv: string): CsvRow[] {
  const t = parseCsv(csv);
  if (t.problem) throw badRequest(t.problem, 'The file could not be read.');
  const missing = missingColumns(kind, t.columns);
  if (missing.length) throw badRequest('missing_columns', `The file has no column named ${missing.join(', ')}.`, { columns: missing.join(', ') });
  return t.rows;
}

type Person = { line: number; email: string; fullName: string; fullNameAr: string | null; role: string; studentNumber: string | null; cardNumber: string | null; departmentId: string | null };
type Existing = { id: string; email: string; fullName: string; fullNameAr: string | null; role: string; studentNumber: string | null; cardNumber: string | null; departmentId: string | null };

/**
 * Bulk loading of real data by an administrator. Every import runs the same checks as a preview
 * first; rows with a problem are listed and skipped, and the rest are saved in one transaction.
 */
export function importRoutes(ctx: ServiceContext<UserConfig>) {
  const { app, sql } = ctx;
  const bodyLimit = 5 * 1024 * 1024;

  app.post('/imports/people', { bodyLimit, preHandler: ctx.requirePermission('users.manage') }, async (req): Promise<ImportResult> => {
    const me = ctx.user(req);
    const body = ctx.parse(peopleRequest, req.body);
    const rows = readTable('people', body.csv);
    const result = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext('users.import'))`;
      const errors: ImportError[] = [];
      const reject = (r: CsvRow, value: string, reason: string) => void errors.push({ line: r.line, value: value.slice(0, 80), reason });
      const departments = new Map((await tx`select id, code from departments`).map((d) => [String(d.code), String(d.id)]));
      const known = (await tx`select id, email::text as email, full_name, full_name_ar, role, student_number, card_number, department_id from users`) as unknown as Existing[];
      const byEmail = new Map(known.map((u) => [u.email.toLowerCase(), u]));
      const numberOwner = new Map(known.filter((u) => u.studentNumber).map((u) => [u.studentNumber!, u.email.toLowerCase()]));
      const cardOwner = new Map(known.filter((u) => u.cardNumber).map((u) => [u.cardNumber!, u.email.toLowerCase()]));
      const seen = new Set<string>();
      const create: Person[] = [];
      const update: (Person & { id: string })[] = [];
      let unchanged = 0;

      for (const r of rows) {
        const v = r.values;
        const email = universityEmail.safeParse(v.email);
        if (!email.success) { reject(r, v.email!, 'invalid_email'); continue; }
        const key = email.data;
        if (seen.has(key)) { reject(r, key, 'duplicate_row'); continue; }
        seen.add(key);
        if (v.full_name!.length < 2 || v.full_name!.length > 120) { reject(r, v.full_name || key, 'invalid_name'); continue; }
        if ((v.full_name_ar ?? '').length > 120) { reject(r, v.full_name_ar!, 'invalid_name'); continue; }
        const role = v.role!.toLowerCase().replace(/[\s-]+/g, '_');
        if (!(ROLES as readonly string[]).includes(role)) { reject(r, v.role || key, 'unknown_role'); continue; }
        const department = v.department ? departments.get(v.department.toUpperCase()) : null;
        if (department === undefined) { reject(r, v.department!, 'unknown_department'); continue; }
        const number = v.student_number || null;
        if (number && (role !== 'student' || number.length > 32)) { reject(r, number, 'invalid_student_number'); continue; }
        if (number && (numberOwner.get(number) ?? key) !== key) { reject(r, number, 'student_number_taken'); continue; }
        const card = v.card_number ? cardNumber.safeParse(v.card_number) : null;
        if (card && !card.success) { reject(r, v.card_number!, 'invalid_card_number'); continue; }
        const cardNo = card?.data ?? null;
        if (cardNo && (cardOwner.get(cardNo) ?? key) !== key) { reject(r, v.card_number!, 'card_number_taken'); continue; }
        const before = byEmail.get(key);
        // A role change ends sessions and is audited per person, so it stays a deliberate act on the person's page.
        if (before && before.role !== role) { reject(r, key, 'role_differs'); continue; }
        if (number) numberOwner.set(number, key);
        if (cardNo) cardOwner.set(cardNo, key);
        // An empty cell never clears a value that is already on the account.
        const p: Person = {
          line: r.line, email: key, fullName: v.full_name!, role,
          fullNameAr: v.full_name_ar || before?.fullNameAr || null,
          studentNumber: number ?? before?.studentNumber ?? null,
          cardNumber: cardNo ?? before?.cardNumber ?? null,
          departmentId: department ?? before?.departmentId ?? null,
        };
        if (!before) create.push(p);
        else if (before.fullName === p.fullName && before.fullNameAr === p.fullNameAr && before.studentNumber === p.studentNumber && before.cardNumber === p.cardNumber && before.departmentId === p.departmentId) unchanged++;
        else update.push({ ...p, id: before.id });
      }

      if (body.apply) {
        // No password is set: each person chooses their own from the emailed link.
        for (let i = 0; i < create.length; i += 500)
          await tx`insert into users ${tx(
            create.slice(i, i + 500).map((p) => ({
              email: p.email, full_name: p.fullName, full_name_ar: p.fullNameAr, role: p.role, student_number: p.studentNumber,
              card_number: p.cardNumber, department_id: p.departmentId, welcome_pending: body.sendWelcome,
            })),
          )}`;
        for (const p of update)
          await tx`update users set full_name = ${p.fullName}, full_name_ar = ${p.fullNameAr}, student_number = ${p.studentNumber}, card_number = ${p.cardNumber}, department_id = ${p.departmentId}, updated_at = now() where id = ${p.id}`;
      }
      return { applied: body.apply, rows: rows.length, counts: { create: create.length, update: update.length, unchanged }, errors };
    });
    if (result.applied) await recordAudit(sql, { userId: me.userId, action: 'people_imported', result: 'success', detail: { ...result.counts, rejected: result.errors.length }, ip: req.ip });
    return result;
  });

  app.post('/imports/enrolments', { bodyLimit, preHandler: ctx.requirePermission('courses.assign') }, async (req): Promise<ImportResult> => {
    const me = ctx.user(req);
    const body = ctx.parse(enrolmentRequest, req.body);
    const rows = readTable('enrolments', body.csv);
    const result = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext('users.import'))`;
      return importEnrolments(tx, rows, { ...body, by: me.userId });
    });
    if (result.applied) await recordAudit(sql, { userId: me.userId, action: 'enrolments_imported', result: 'success', detail: { ...result.counts, rejected: result.errors.length, replace: body.replace }, ip: req.ip });
    return result;
  });
}

type CourseDraft = { id: string | null; code: string; title: string; titleAr: string | null; term: string; students: Set<string>; instructors: Set<string>; hasError: boolean };

/** One row per enrolment. A row with no student number only describes the course. */
async function importEnrolments(tx: Db, rows: CsvRow[], opts: { apply: boolean; replace: boolean; by: string }): Promise<ImportResult> {
  const errors: ImportError[] = [];
  const people = await tx`select id, email::text as email, role, student_number, active from users where role in ('student','instructor')`;
  const byNumber = new Map(people.filter((p) => p.role === 'student' && p.studentNumber).map((p) => [String(p.studentNumber), String(p.id)]));
  const instructors = new Map(people.filter((p) => p.role === 'instructor' && p.active).map((p) => [String(p.email).toLowerCase(), String(p.id)]));
  const existing = await tx`select id, code, term, title, title_ar from courses`;
  const keyOf = (code: string, term: string) => `${code.toUpperCase()}\n${term.toLowerCase()}`;
  const courseOf = new Map(existing.map((c) => [keyOf(String(c.code), String(c.term)), c]));
  const drafts = new Map<string, CourseDraft>();

  for (const r of rows) {
    const v = r.values;
    const code = v.course_code!.toUpperCase();
    const reject = (value: string, reason: string) => void errors.push({ line: r.line, value: value.slice(0, 80), reason });
    if (!code || code.length > 20) { reject(v.course_code!, 'invalid_course_code'); continue; }
    if (!v.term || v.term.length > 40) { reject(v.term || code, 'invalid_term'); continue; }
    const key = keyOf(code, v.term);
    let d = drafts.get(key);
    if (!d) {
      if (!v.course_title || v.course_title.length > 200) { reject(v.course_title || code, 'invalid_title'); continue; }
      const before = courseOf.get(key);
      d = {
        id: before ? String(before.id) : null, code: before ? String(before.code) : code, term: before ? String(before.term) : v.term,
        title: v.course_title, titleAr: v.course_title_ar || (before?.titleAr as string | null) || null, students: new Set(), instructors: new Set(), hasError: false,
      };
      drafts.set(key, d);
    }
    if (v.instructor_email) {
      const id = instructors.get(v.instructor_email.toLowerCase());
      if (id) d.instructors.add(id);
      else reject(v.instructor_email, 'unknown_instructor');
    }
    if (v.student_number) {
      const id = byNumber.get(v.student_number);
      if (!id) {
        d.hasError = true;
        reject(v.student_number, 'unknown_student');
      } else if (d.students.has(id)) {
        // The same student twice is harmless when the second row only adds another instructor.
        if (!v.instructor_email) reject(v.student_number, 'duplicate_row');
      } else d.students.add(id);
    }
  }

  const counts = { newCourses: 0, courses: drafts.size, enrol: 0, remove: 0, instructors: 0, kept: 0 };
  for (const d of drafts.values()) {
    if (!d.id) counts.newCourses++;
    const current = new Set(d.id ? (await tx`select student_id from enrollments where course_id = ${d.id}`).map((e) => String(e.studentId)) : []);
    const teaching = new Set(d.id ? (await tx`select instructor_id from course_instructors where course_id = ${d.id}`).map((e) => String(e.instructorId)) : []);
    const add = [...d.students].filter((s) => !current.has(s));
    // A class list with an unrecognised number, or with no students at all, is not a safe basis for removing people.
    const complete = d.students.size > 0 && !d.hasError;
    const leaving = [...current].filter((s) => !d.students.has(s));
    const remove = opts.replace && complete ? leaving : [];
    if (opts.replace && !complete) counts.kept += leaving.length;
    const assign = [...d.instructors].filter((i) => !teaching.has(i));
    counts.enrol += add.length;
    counts.remove += remove.length;
    counts.instructors += assign.length;
    if (!opts.apply) continue;
    let id = d.id;
    if (id) await tx`update courses set title = ${d.title}, title_ar = ${d.titleAr}, synced_at = now() where id = ${id}`;
    else {
      const [row] = await tx`insert into courses (sis_id, code, title, title_ar, term) values (${`import:${d.term}:${d.code}`}, ${d.code}, ${d.title}, ${d.titleAr}, ${d.term}) returning id`;
      id = String(row!.id);
    }
    for (let i = 0; i < add.length; i += 1000) await tx`insert into enrollments ${tx(add.slice(i, i + 1000).map((s) => ({ course_id: id, student_id: s })))} on conflict do nothing`;
    if (remove.length) await tx`delete from enrollments where course_id = ${id} and student_id in ${tx(remove)}`;
    for (const i of assign) await tx`insert into course_instructors (course_id, instructor_id, assigned_by) values (${id}, ${i}, ${opts.by}) on conflict do nothing`;
  }
  return { applied: opts.apply, rows: rows.length, counts, errors };
}
