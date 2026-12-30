import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { buildingInput, cameraInput, equipmentInput, spaceEquipmentInput, simulateExternals, spaceInput } from '@modaragna/contracts';
import { changedFields, badRequest, conflict, createOutbox, createService, HttpError, loadConfig, notFound, start, type ServiceContext, type Sql } from '@modaragna/service-kit';

import { deviceIdOf, keyHash, keyMatches, newDeviceKey } from './device-key.js';
import { campusImportRoutes } from './imports.js';
import { labAccessRoutes } from './lab-access.js';
import { maintenanceRoutes } from './maintenance.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const simulate = simulateExternals;

export async function buildApp(opts: { jobs?: boolean } = {}) {
  const config = loadConfig(4002);
  const ctx = await createService({
    name: 'campus',
    schema: 'campus',
    config,
    migrationsDir: process.env.MIGRATIONS_DIR ?? path.resolve(here, '../migrations'),
  });
  const { app, sql, call } = ctx;
  const read = { preHandler: ctx.requirePermission('campus.read') };
  const manage = { preHandler: ctx.requirePermission('campus.manage') };
  const equipManage = { preHandler: ctx.requirePermission('equipment.manage') };
  /* Departments live in the user service; check the id there before storing it. */
  const checkDepartment = async (id: string | null | undefined) => {
    if (!id) return;
    const ok = await call('user', `/internal/departments/${id}`).then(() => true, (e: { status?: number }) => {
      if (e?.status === 404) return false;
      throw e;
    });
    if (!ok) throw badRequest('unknown_department', 'Choose an existing department.');
  };
  const audit = (req: Parameters<typeof ctx.user>[0], action: string, detail: Record<string, unknown>) =>
    call('user', '/internal/audit', { body: { userId: ctx.user(req).userId, action, result: 'success', detail, ip: req.ip } }).catch(() => {});

  /* ---------------- Buildings (FR 3.1) ---------------- */
  app.get('/buildings', read, async () => ({
    items: await sql`
      select b.*,
        (select count(*)::int from spaces s where s.building_id = b.id) as space_count,
        (select count(*)::int from spaces s where s.building_id = b.id and s.kind = 'shared_area') as shared_area_count,
        (select coalesce(sum(capacity), 0)::int from spaces s where s.building_id = b.id and s.kind = 'shared_area') as shared_capacity
      from buildings b order by b.code`,
  }));

  app.get<{ Params: { id: string } }>('/buildings/:id', read, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [b] = await sql`select * from buildings where id = ${id}`;
    if (!b) throw notFound('building');
    const spaces = await sql`
      select s.*, (select count(*)::int from cameras c where c.space_id = s.id) as camera_count,
        coalesce((select json_agg(json_build_object('id', e.id, 'code', e.code, 'name', e.name, 'nameAr', e.name_ar, 'quantity', se.quantity) order by e.name)
                  from space_equipment se join equipment e on e.id = se.equipment_id where se.space_id = s.id), '[]') as equipment
      from spaces s where s.building_id = ${id} order by s.floor, s.name`;
    return { building: b, spaces };
  });

  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const hoursOf = (h: z.infer<typeof buildingInput>['hours']) => ({ days: h?.days ?? null, from: h ? minutes(h.opens) : null, to: h ? minutes(h.closes) : null });

  app.post('/buildings', manage, async (req, reply) => {
    const b = ctx.parse(buildingInput, req.body);
    const [dup] = await sql`select 1 from buildings where code = ${b.code}`;
    if (dup) throw conflict('code_taken', 'Another building already uses this code.');
    await checkDepartment(b.departmentId);
    const h = hoursOf(b.hours);
    const [row] = await sql`
      insert into buildings (code, name, name_ar, latitude, longitude, plan_x, plan_y, plan_w, plan_h, department_id, open_days, open_min, close_min)
      values (${b.code}, ${b.name}, ${b.nameAr ?? null}, ${b.latitude}, ${b.longitude}, ${b.planX}, ${b.planY}, ${b.planW}, ${b.planH}, ${b.departmentId ?? null}, ${h.days}, ${h.from}, ${h.to})
      returning *`;
    await audit(req, 'building_created', { id: row!.id, code: b.code });
    return reply.status(201).send({ building: row });
  });

  app.patch<{ Params: { id: string } }>('/buildings/:id', manage, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const b = ctx.parse(buildingInput, req.body);
    const [dup] = await sql`select 1 from buildings where code = ${b.code} and id <> ${id}`;
    if (dup) throw conflict('code_taken', 'Another building already uses this code.');
    if (b.departmentId !== undefined) await checkDepartment(b.departmentId);
    const [before] = await sql`select * from buildings where id = ${id}`;
    if (!before) throw notFound('building');
    const h = b.hours === undefined ? { days: before.openDays as string[] | null, from: before.openMin as number | null, to: before.closeMin as number | null } : hoursOf(b.hours);
    const [row] = await sql`
      update buildings set code = ${b.code}, name = ${b.name}, name_ar = ${b.nameAr ?? null}, latitude = ${b.latitude}, longitude = ${b.longitude},
        plan_x = ${b.planX}, plan_y = ${b.planY}, plan_w = ${b.planW}, plan_h = ${b.planH},
        department_id = ${b.departmentId === undefined ? sql`department_id` : (b.departmentId ?? null)},
        open_days = ${h.days}, open_min = ${h.from}, close_min = ${h.to}, updated_at = now()
      where id = ${id} returning *`;
    if (!row) throw notFound('building');
    await audit(req, 'building_updated', { id, code: row.code, ...changedFields(before, row, ['code', 'name', 'nameAr', 'latitude', 'longitude', 'planX', 'planY', 'planW', 'planH', 'departmentId', 'openDays', 'openMin', 'closeMin']) });
    return { building: row };
  });

  app.delete<{ Params: { id: string } }>('/buildings/:id', manage, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [{ n }] = (await sql`select count(*)::int as n from spaces where building_id = ${id}`) as unknown as [{ n: number }];
    if (n > 0) throw conflict('building_has_spaces', 'Remove or move this building’s spaces first.', { spaces: n });
    const [row] = await sql`delete from buildings where id = ${id} returning code`;
    if (!row) throw notFound('building');
    await audit(req, 'building_deleted', { id, code: row.code });
    return { ok: true };
  });

  /* ---------------- Spaces (FR 3.2, 3.5) ---------------- */
  const spaceSelect = () => sql`
    select s.*, b.name as building_name, b.name_ar as building_name_ar, b.code as building_code, b.open_days as building_open_days, b.open_min as building_open_min, b.close_min as building_close_min,
      exists (select 1 from cameras c where c.space_id = s.id and c.purpose = 'attendance' and c.active) as has_attendance_camera,
      exists (select 1 from cameras c where c.space_id = s.id and c.purpose = 'occupancy' and c.active) as has_occupancy_camera,
      coalesce(s.department_id, b.department_id) as effective_department_id,
      coalesce((select json_agg(json_build_object('id', e.id, 'code', e.code, 'name', e.name, 'nameAr', e.name_ar, 'quantity', se.quantity) order by e.name)
                from space_equipment se join equipment e on e.id = se.equipment_id where se.space_id = s.id), '[]') as equipment
    from spaces s join buildings b on b.id = s.building_id`;

  app.get('/spaces', read, async (req) => {
    const q = ctx.parse(z.object({ buildingId: z.uuid().optional(), kind: z.enum(['classroom', 'laboratory', 'shared_area', 'teaching']).optional() }), req.query);
    const kindFilter = q.kind === 'teaching' ? sql`s.kind in ('classroom','laboratory')` : q.kind ? sql`s.kind = ${q.kind}` : sql`true`;
    return {
      items: await sql`${spaceSelect()} where (${q.buildingId ?? null}::uuid is null or s.building_id = ${q.buildingId ?? null}) and ${kindFilter} order by b.code, s.floor, s.name`,
    };
  });

  app.get<{ Params: { id: string } }>('/spaces/:id', read, async (req) => {
    const [s] = await sql`${spaceSelect()} where s.id = ${ctx.parse(z.uuid(), req.params.id)}`;
    if (!s) throw notFound('space');
    return { space: s };
  });

  app.post('/spaces', manage, async (req, reply) => {
    const s = ctx.parse(spaceInput, req.body);
    const [b] = await sql`select 1 from buildings where id = ${s.buildingId}`;
    if (!b) throw badRequest('unknown_building', 'Choose an existing building.');
    const [dup] = await sql`select 1 from spaces where building_id = ${s.buildingId} and name = ${s.name}`;
    if (dup) throw conflict('name_taken', 'This building already has a space with this name.');
    await checkDepartment(s.departmentId);
    const status = s.status ?? 'available';
    const [row] = await sql`
      insert into spaces (building_id, name, name_ar, kind, area_type, floor, capacity, department_id, restricted, status, unavailable_reason, status_changed_at)
      values (${s.buildingId}, ${s.name}, ${s.nameAr ?? null}, ${s.kind}, ${s.kind === 'shared_area' ? s.areaType! : null}, ${s.floor}, ${s.capacity},
        ${s.departmentId ?? null}, ${s.restricted ?? false}, ${status}, ${status === 'unavailable' ? s.unavailableReason! : null}, ${status === 'unavailable' ? sql`now()` : null})
      returning *`;
    await audit(req, 'space_created', { id: row!.id, name: s.name, kind: s.kind });
    return reply.status(201).send({ space: row });
  });

  app.patch<{ Params: { id: string } }>('/spaces/:id', manage, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const s = ctx.parse(spaceInput, req.body);
    const [before] = await sql`select kind, restricted, status, unavailable_reason, department_id from spaces where id = ${id}`;
    if (!before) throw notFound('space');
    if (s.departmentId !== undefined) await checkDepartment(s.departmentId);
    // Fields left out keep their value, so older clients cannot clear them by accident.
    const restricted = s.restricted ?? (s.kind === 'laboratory' ? (before.restricted as boolean) : false);
    const status = (s.status ?? before.status) as 'available' | 'unavailable';
    const reason = status === 'unavailable' ? (s.unavailableReason ?? (before.unavailableReason as string | null)) : null;
    if (status === 'unavailable' && !reason) throw badRequest('reason_required', 'Say why the room is unavailable.');
    const departmentId = s.departmentId === undefined ? (before.departmentId as string | null) : (s.departmentId ?? null);
    if (before.kind !== s.kind) {
      const [cam] = await sql`select 1 from cameras where space_id = ${id}`;
      if (cam) throw conflict('kind_has_cameras', 'Remove this space’s cameras before changing its type, because camera purposes depend on it.');
    }
    const [dup] = await sql`select 1 from spaces where building_id = ${s.buildingId} and name = ${s.name} and id <> ${id}`;
    if (dup) throw conflict('name_taken', 'This building already has a space with this name.');
    const [row] = await sql`
      update spaces set building_id = ${s.buildingId}, name = ${s.name}, name_ar = ${s.nameAr ?? null}, kind = ${s.kind},
        area_type = ${s.kind === 'shared_area' ? s.areaType! : null}, floor = ${s.floor}, capacity = ${s.capacity},
        department_id = ${departmentId}, restricted = ${restricted}, status = ${status}, unavailable_reason = ${reason},
        status_changed_at = ${status !== before.status ? sql`now()` : sql`status_changed_at`}, updated_at = now()
      where id = ${id} returning *`;
    if (status !== before.status)
      await audit(req, 'space_status_changed', { id, from: before.status, to: status, reason });
    if (restricted !== before.restricted) await audit(req, 'lab_restriction_changed', { id, restricted });
    // Keep the simulated camera's notion of capacity in step.
    if (simulate()) {
      const cams = await sql`select id, purpose from cameras where space_id = ${id}`;
      for (const c of cams)
        await call('externals', `/internal/cameras/${c.id}/profile`, { method: 'PUT', body: { capacity: s.capacity, areaType: row!.areaType ?? null, purpose: c.purpose } }).catch(() => {});
    }
    await audit(req, 'space_updated', { id, name: row!.name, ...changedFields(before, row!, ['buildingId', 'name', 'nameAr', 'kind', 'areaType', 'floor', 'capacity', 'departmentId', 'restricted', 'status', 'unavailableReason']) });
    return { space: row };
  });

  /* FR 3.5: a space with occupancy or attendance history needs explicit confirmation. */
  app.delete<{ Params: { id: string }; Querystring: { confirm?: string } }>('/spaces/:id', manage, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [s] = await sql`select id, name, kind from spaces where id = ${id}`;
    if (!s) throw notFound('space');
    const [occ, att] = await Promise.all([
      s.kind === 'shared_area'
        ? call<{ records: number }>('occupancy', `/internal/areas/${id}/history-size`).catch(() => ({ records: -1 }))
        : Promise.resolve({ records: 0 }),
      s.kind !== 'shared_area'
        ? call<{ records: number }>('attendance', `/internal/rooms/${id}/history-size`).catch(() => ({ records: -1 }))
        : Promise.resolve({ records: 0 }),
    ]);
    const hasHistory = occ.records !== 0 || att.records !== 0;
    if (hasHistory && req.query.confirm !== 'true') {
      throw new HttpError(409, 'confirmation_required', 'This space has history. Confirm to delete it.', {
        occupancyRecords: occ.records,
        attendanceRecords: att.records,
      });
    }
    const [access] = await sql`select count(*)::int as n from lab_access_attempts where space_id = ${id}`;
    if ((access?.n as number) > 0)
      throw conflict('space_has_access_history', 'This laboratory has a record of access attempts, which is kept. Mark it unavailable instead.', { attempts: access!.n });
    const [tickets] = await sql`select count(*)::int as n from maintenance_tickets where space_id = ${id}`;
    if ((tickets?.n as number) > 0)
      throw conflict('space_has_maintenance_history', 'This room has maintenance records, which are kept. Mark it unavailable instead.', { tickets: tickets!.n });
    const cams = await sql`select id from cameras where space_id = ${id}`;
    await sql`delete from spaces where id = ${id}`;
    if (simulate()) for (const c of cams) await call('externals', `/internal/cameras/${c.id}`, { method: 'DELETE' }).catch(() => {});
    await audit(req, 'space_deleted', { id, name: s.name, hadHistory: hasHistory });
    return { ok: true };
  });

  /* ---------------- Equipment (Phase 1) ---------------- */
  app.get('/equipment', read, async () => ({
    items: await sql`
      select e.*, (select count(*)::int from space_equipment se where se.equipment_id = e.id) as room_count
      from equipment e order by e.name`,
  }));

  app.post('/equipment', equipManage, async (req, reply) => {
    const e = ctx.parse(equipmentInput, req.body);
    const [dup] = await sql`select 1 from equipment where code = ${e.code}`;
    if (dup) throw conflict('code_taken', 'Another equipment type already uses this code.');
    const [row] = await sql`insert into equipment (code, name, name_ar) values (${e.code}, ${e.name}, ${e.nameAr ?? null}) returning *`;
    await audit(req, 'equipment_created', { id: row!.id, code: e.code });
    return reply.status(201).send({ equipment: row });
  });

  app.delete<{ Params: { id: string } }>('/equipment/:id', equipManage, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [used] = await sql`select count(*)::int as n from space_equipment where equipment_id = ${id}`;
    if ((used?.n as number) > 0) throw conflict('equipment_in_use', 'Remove this equipment from its rooms first.', { rooms: used!.n });
    const [tickets] = await sql`select count(*)::int as n from maintenance_tickets where equipment_id = ${id}`;
    if ((tickets?.n as number) > 0) throw conflict('equipment_has_maintenance_history', 'This equipment has maintenance records, which are kept.', { tickets: tickets!.n });
    const [row] = await sql`delete from equipment where id = ${id} returning code`;
    if (!row) throw notFound('equipment');
    await audit(req, 'equipment_deleted', { id, code: row.code });
    return { ok: true };
  });

  /* The full list of equipment in a room, replaced as a whole. */
  app.put<{ Params: { id: string } }>('/spaces/:id/equipment', equipManage, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const { items } = ctx.parse(spaceEquipmentInput, req.body);
    const [sp] = await sql`select kind from spaces where id = ${id}`;
    if (!sp) throw notFound('space');
    if (sp.kind === 'shared_area') throw badRequest('not_a_room', 'Equipment is tracked for classrooms and laboratories only.');
    const ids = [...new Set(items.map((i) => i.equipmentId))];
    if (ids.length !== items.length) throw badRequest('duplicate_equipment', 'List each equipment type once.');
    if (ids.length) {
      const found = await sql`select id from equipment where id in ${sql(ids)}`;
      if (found.length !== ids.length) throw badRequest('unknown_equipment', 'Choose existing equipment.');
    }
    await sql.begin(async (tx) => {
      await tx`delete from space_equipment where space_id = ${id}`;
      for (const i of items) await tx`insert into space_equipment (space_id, equipment_id, quantity) values (${id}, ${i.equipmentId}, ${i.quantity})`;
    });
    await audit(req, 'space_equipment_set', { id, items });
    const [row] = await sql`${spaceSelect()} where s.id = ${id}`;
    return { space: row };
  });

  /* ---------------- Cameras (FR 3.3, 3.4) ---------------- */
  const camGuard = { preHandler: ctx.requirePermission('cameras.manage') };
  app.get('/cameras', camGuard, async () => {
    const items = await sql`
      select c.id, c.space_id, c.label, c.purpose, c.stream_url, c.active, c.created_at, c.key_created_at, s.name as space_name, s.name_ar as space_name_ar, s.kind as space_kind, b.code as building_code, b.name as building_name
      from cameras c join spaces s on s.id = c.space_id join buildings b on b.id = s.building_id
      order by b.code, s.name, c.label`;
    const health = await call<{ items: { cameraId: string; online: boolean; lastSeenAt: string | null; offlineSince: string | null }[] }>(
      'occupancy',
      '/internal/camera-health',
    ).catch(() => ({ items: [] }));
    const byId = new Map(health.items.map((h) => [h.cameraId, h]));
    return {
      items: items.map((c) => ({ ...c, health: byId.get(String(c.id)) ?? { online: null, lastSeenAt: null, offlineSince: null } })),
      healthAvailable: health.items.length > 0 || items.length === 0,
    };
  });

  app.post('/cameras', camGuard, async (req, reply) => {
    const c = ctx.parse(cameraInput, req.body);
    const [space] = await sql`select id, kind, capacity, area_type from spaces where id = ${c.spaceId}`;
    if (!space) throw badRequest('unknown_space', 'Choose an existing space.');
    // FR 4.7: no occupancy counting in classrooms or laboratories; attendance cameras only in teaching rooms.
    if (c.purpose === 'occupancy' && space.kind !== 'shared_area')
      throw badRequest('purpose_not_allowed', 'Occupancy cameras can only be placed in shared areas. Classrooms and laboratories are never counted.');
    if (c.purpose === 'attendance' && space.kind === 'shared_area')
      throw badRequest('purpose_not_allowed', 'Attendance cameras can only be placed in classrooms or laboratories.');
    // Recognising faces needs a real model and a data protection review; until then attendance uses the QR code.
    if (c.purpose === 'attendance' && !simulate()) throw badRequest('face_recognition_off', 'Attendance cameras are not available. Classes use the QR code.');
    const [row] = await sql`
      insert into cameras (space_id, label, purpose, stream_url) values (${c.spaceId}, ${c.label}, ${c.purpose}, ${c.streamUrl ?? null})
      returning id, space_id, label, purpose, stream_url, active, created_at`;
    if (simulate())
      await call('externals', `/internal/cameras/${row!.id}/profile`, {
        method: 'PUT',
        body: { capacity: space.capacity, areaType: space.areaType ?? null, purpose: c.purpose },
      }).catch((err) => req.log.warn({ err }, 'could not provision simulated camera'));
    await audit(req, 'camera_registered', { id: row!.id, purpose: c.purpose, spaceId: c.spaceId });
    return reply.status(201).send({ camera: row });
  });

  app.patch<{ Params: { id: string } }>('/cameras/:id', camGuard, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const body = ctx.parse(z.object({ label: z.string().trim().min(1).max(60).optional(), active: z.boolean().optional(), streamUrl: z.string().max(300).nullable().optional() }), req.body);
    const [row] = await sql`
      update cameras set label = coalesce(${body.label ?? null}, label), active = coalesce(${body.active ?? null}, active),
        stream_url = ${body.streamUrl === undefined ? sql`stream_url` : body.streamUrl}
      where id = ${id} returning id, space_id, label, purpose, stream_url, active, created_at`;
    if (!row) throw notFound('camera');
    await audit(req, 'camera_updated', { id, ...body });
    return { camera: row };
  });

  app.delete<{ Params: { id: string } }>('/cameras/:id', camGuard, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [row] = await sql`delete from cameras where id = ${id} returning id`;
    if (!row) throw notFound('camera');
    if (simulate()) await call('externals', `/internal/cameras/${id}`, { method: 'DELETE' }).catch(() => {});
    await audit(req, 'camera_removed', { id });
    return { ok: true };
  });

  /* A private key for a real people counter. It is shown once; a new key stops the old one at once. */
  app.post<{ Params: { id: string } }>('/cameras/:id/key', camGuard, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    if (simulate()) throw conflict('counters_simulated', 'Camera feeds are simulated in this installation, so counters cannot be connected.');
    const [cam] = await sql`select purpose from cameras where id = ${id}`;
    if (!cam) throw notFound('camera');
    if (cam.purpose !== 'occupancy') throw badRequest('purpose_not_allowed', 'Only people counters in shared areas report counts.');
    const key = newDeviceKey('mdk', id);
    await sql`update cameras set key_hash = ${keyHash(key)}, key_created_at = now() where id = ${id}`;
    await audit(req, 'counter_key_created', { id });
    return { key };
  });

  /* ---------------- ICampus for other services ---------------- */
  internal(ctx, spaceSelect);
  campusImportRoutes(ctx);
  const outbox = createOutbox(ctx, opts);
  const labs = labAccessRoutes(ctx, outbox, opts);
  const maintenance = maintenanceRoutes(ctx, outbox, opts);

  return { ...ctx, outbox, deadlines: maintenance.deadlines, expiringGrants: labs.expiringGrants };
}

function internal(ctx: ServiceContext, spaceSelect: () => unknown) {
  const { app, sql } = ctx;
  const svc = { preHandler: ctx.requireService };
  app.get<{ Params: { id: string } }>('/internal/departments/:id/usage', svc, async (req) => {
    const id = ctx.parse(z.uuid(), req.params.id);
    const [r] = await sql`select (select count(*)::int from buildings where department_id = ${id}) as buildings, (select count(*)::int from spaces where department_id = ${id}) as spaces`;
    return r;
  });
  app.get('/internal/buildings', svc, async () => ({ items: await sql`select * from buildings order by code` }));
  app.get('/internal/spaces', svc, async () => ({ items: await sql`${spaceSelect() as never} order by b.code, s.floor, s.name` }));
  app.get<{ Params: { id: string } }>('/internal/spaces/:id', svc, async (req) => {
    const [s] = await sql`${spaceSelect() as never} where s.id = ${ctx.parse(z.uuid(), req.params.id)}`;
    if (!s) throw notFound('space');
    return { space: s };
  });
  /* Which camera a counter's key belongs to, for the Occupancy service. */
  app.post('/internal/cameras/verify-key', svc, async (req) => {
    const { key } = ctx.parse(z.object({ key: z.string().max(200) }), req.body);
    const id = deviceIdOf('mdk', key);
    const [cam] = id ? await sql`select id, active, purpose, key_hash from cameras where id = ${id}` : [];
    const ok = !!cam && keyMatches(key, cam.keyHash);
    return { camera: ok && cam!.active && cam!.purpose === 'occupancy' ? { id: cam!.id } : null };
  });
  app.get<{ Querystring: { purpose?: string } }>('/internal/cameras', svc, async (req) => {
    const purpose = req.query.purpose ?? null;
    return {
      items: await sql`
        select c.id, c.label, c.purpose, c.active, c.space_id, s.name as space_name, s.name_ar as space_name_ar, s.kind as space_kind, s.capacity, s.area_type, s.building_id
        from cameras c join spaces s on s.id = c.space_id
        where (${purpose}::text is null or c.purpose = ${purpose})`,
    };
  });
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) await start(await buildApp());
