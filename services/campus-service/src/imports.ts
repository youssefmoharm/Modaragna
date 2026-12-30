import { importRequest, missingColumns, parseCsv, SHARED_AREA_TYPES, SPACE_KINDS, type CsvRow, type ImportError, type ImportResult } from '@modaragna/contracts';
import { badRequest, type ServiceContext } from '@modaragna/service-kit';

type Building = { id: string | null; code: string; name: string; nameAr: string | null; latitude: number; longitude: number };
type Space = {
  id: string | null; building: string; name: string; nameAr: string | null; kind: string; areaType: string | null; floor: number; capacity: number; departmentId: string | null; restricted: boolean;
};

const number = (v: string | undefined) => (v === undefined || v === '' ? NaN : Number(v));
const YES = ['yes', 'true', '1', 'y'];
const NO = ['', 'no', 'false', '0', 'n'];

/** New buildings go on the campus plan in rows of five; the administrator can move them afterwards. */
export function planSlot(n: number) {
  return { x: 40 + (n % 5) * 190, y: Math.min(40 + Math.floor(n / 5) * 150, 880), w: 150, h: 100 };
}

/** Buildings and rooms from one file: a row per room. A building that does not exist yet is created from its first row. */
export function campusImportRoutes(ctx: ServiceContext) {
  const { app, sql, call } = ctx;

  app.post('/imports/rooms', { bodyLimit: 5 * 1024 * 1024, preHandler: ctx.requirePermission('campus.manage') }, async (req): Promise<ImportResult> => {
    const body = ctx.parse(importRequest, req.body);
    const t = parseCsv(body.csv);
    if (t.problem) throw badRequest(t.problem, 'The file could not be read.');
    const missing = missingColumns('rooms', t.columns);
    if (missing.length) throw badRequest('missing_columns', `The file has no column named ${missing.join(', ')}.`, { columns: missing.join(', ') });
    const departments = t.columns.includes('department')
      ? new Map((await call<{ items: { id: string; code: string }[] }>('user', '/internal/departments')).items.map((d) => [d.code, d.id]))
      : new Map<string, string>();

    const result = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext('campus.import'))`;
      const errors: ImportError[] = [];
      const reject = (r: CsvRow, value: string | undefined, reason: string) => void errors.push({ line: r.line, value: (value ?? '').slice(0, 80), reason });
      const buildings = new Map(
        (await tx`select id, code, name, name_ar, latitude, longitude from buildings`).map((b) => [String(b.code).toUpperCase(), { ...b, id: String(b.id) } as unknown as Building]),
      );
      const placed = buildings.size;
      const newBuildings: Building[] = [];
      const existing = new Map(
        (await tx`
          select s.id, s.name, s.name_ar, s.kind, s.area_type, s.floor, s.capacity, s.department_id, s.restricted, b.code as building,
            exists (select 1 from cameras c where c.space_id = s.id) as has_cameras
          from spaces s join buildings b on b.id = s.building_id`).map((s) => [`${String(s.building).toUpperCase()}\n${String(s.name).toLowerCase()}`, s]),
      );
      const seen = new Set<string>();
      const create: Space[] = [];
      const update: Space[] = [];
      let unchanged = 0;

      for (const r of t.rows) {
        const v = r.values;
        const code = v.building_code!.toUpperCase();
        if (!code || code.length > 12) { reject(r, v.building_code, 'invalid_building_code'); continue; }
        if (!v.name || v.name.length > 80 || (v.name_ar ?? '').length > 80) { reject(r, v.name || code, 'invalid_name'); continue; }
        const key = `${code}\n${v.name.toLowerCase()}`;
        if (seen.has(key)) { reject(r, `${code} ${v.name}`, 'duplicate_row'); continue; }
        const kind = v.kind!.toLowerCase().replace(/[\s-]+/g, '_');
        if (!(SPACE_KINDS as readonly string[]).includes(kind)) { reject(r, v.kind, 'unknown_kind'); continue; }
        const areaType = kind === 'shared_area' ? (v.area_type ?? '').toLowerCase().replace(/[\s-]+/g, '_') : null;
        if (areaType !== null && !(SHARED_AREA_TYPES as readonly string[]).includes(areaType)) { reject(r, v.area_type || v.name, 'unknown_area_type'); continue; }
        const floor = number(v.floor);
        if (!Number.isInteger(floor) || floor < -5 || floor > 60) { reject(r, v.floor, 'invalid_floor'); continue; }
        const capacity = number(v.capacity);
        if (!Number.isInteger(capacity) || capacity < 1 || capacity > 5000) { reject(r, v.capacity, 'invalid_capacity'); continue; }
        const department = v.department ? departments.get(v.department.toUpperCase()) : null;
        if (department === undefined) { reject(r, v.department, 'unknown_department'); continue; }
        const flag = (v.restricted ?? '').toLowerCase();
        if (![...YES, ...NO].includes(flag) || (YES.includes(flag) && kind !== 'laboratory')) { reject(r, v.restricted, 'invalid_restricted'); continue; }
        const before = existing.get(key);
        if (before && before.kind !== kind && before.hasCameras) { reject(r, v.name, 'kind_has_cameras'); continue; }
        if (!buildings.has(code)) {
          const lat = number(v.latitude);
          const lng = number(v.longitude);
          if (!v.building_name || v.building_name.length > 80 || (v.building_name_ar ?? '').length > 80 || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) {
            reject(r, code, 'new_building_needs_details');
            continue;
          }
          const b = { id: null, code, name: v.building_name, nameAr: v.building_name_ar || null, latitude: lat, longitude: lng };
          buildings.set(code, b);
          newBuildings.push(b);
        }
        seen.add(key);
        // An empty optional cell keeps what the room already has.
        const s: Space = {
          id: before ? String(before.id) : null, building: code, name: before ? String(before.name) : v.name, kind, areaType, floor, capacity,
          nameAr: v.name_ar || (before?.nameAr as string | null) || null,
          departmentId: department ?? (before?.departmentId as string | null) ?? null,
          restricted: kind === 'laboratory' && (flag === '' ? ((before?.restricted as boolean | undefined) ?? false) : YES.includes(flag)),
        };
        if (!before) create.push(s);
        else if (before.kind === kind && before.areaType === areaType && before.floor === floor && before.capacity === capacity && before.nameAr === s.nameAr && before.departmentId === s.departmentId && before.restricted === s.restricted) unchanged++;
        else update.push(s);
      }

      if (body.apply) {
        for (const [i, b] of newBuildings.entries()) {
          const p = planSlot(placed + i);
          const [row] = await tx`
            insert into buildings (code, name, name_ar, latitude, longitude, plan_x, plan_y, plan_w, plan_h)
            values (${b.code}, ${b.name}, ${b.nameAr}, ${b.latitude}, ${b.longitude}, ${p.x}, ${p.y}, ${p.w}, ${p.h}) returning id`;
          b.id = String(row!.id);
        }
        for (const s of create)
          await tx`
            insert into spaces (building_id, name, name_ar, kind, area_type, floor, capacity, department_id, restricted)
            values (${buildings.get(s.building)!.id}, ${s.name}, ${s.nameAr}, ${s.kind}, ${s.areaType}, ${s.floor}, ${s.capacity}, ${s.departmentId}, ${s.restricted})`;
        for (const s of update)
          await tx`
            update spaces set name_ar = ${s.nameAr}, kind = ${s.kind}, area_type = ${s.areaType}, floor = ${s.floor}, capacity = ${s.capacity},
              department_id = ${s.departmentId}, restricted = ${s.restricted}, updated_at = now() where id = ${s.id}`;
      }
      return { applied: body.apply, rows: t.rows.length, counts: { newBuildings: newBuildings.length, create: create.length, update: update.length, unchanged }, errors };
    });
    if (result.applied)
      await call('user', '/internal/audit', {
        body: { userId: ctx.user(req).userId, action: 'rooms_imported', result: 'success', detail: { ...result.counts, rejected: result.errors.length }, ip: req.ip },
      }).catch(() => {});
    return result;
  });
}
