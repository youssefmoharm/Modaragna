/** Demo maintenance: four invented technicians, six weeks of finished repairs, and open tickets at every step. */
import { MAINTENANCE_TARGET_HOURS, maintenanceReference, maintenanceScore, type MaintenanceCategory, type MaintenancePriority, type MaintenanceStatus } from '@modaragna/contracts';
import type { Sql } from '@modaragna/service-kit';

const TECHNICIANS = [
  { key: 'sami', fullName: 'Sami Abdelrahman', fullNameAr: 'سامي عبد الرحمن', trade: 'electrical', phone: '+20 100 000 0101' },
  { key: 'adel', fullName: 'Adel Shawky', fullNameAr: 'عادل شوقي', trade: 'air_conditioning', phone: '+20 100 000 0102' },
  { key: 'ghada', fullName: 'Ghada Selim', fullNameAr: 'غادة سليم', trade: 'classroom_equipment', phone: '+20 100 000 0103' },
  { key: 'wael', fullName: 'Wael Anwar', fullNameAr: 'وائل أنور', trade: 'general', phone: '+20 100 000 0104' },
] as const;
type Tech = (typeof TECHNICIANS)[number]['key'];

type Item = {
  room: string; item?: string; by: string; days: number; title: string; text: string; category: MaintenanceCategory; tech?: Tech; status: MaintenanceStatus;
  safety?: 'none' | 'possible' | 'danger'; people?: number; disruption?: 'none' | 'partial' | 'stopped'; hours?: number; fix?: string; soon?: boolean;
};
/** Finished work, newest last. `hours` is how long the fix took. */
const DONE: Item[] = [
  { room: 'Hall E201', item: 'projector', by: 'hana', days: 41, title: 'Left projector has no signal', text: 'The left projector shows "no input" with every laptop we tried.', category: 'classroom_equipment', tech: 'ghada', people: 32, disruption: 'partial', hours: 30, fix: 'Replaced the wall plate and tested both inputs.', status: 'closed' },
  { room: 'Cafeteria', by: 'facility', days: 38, title: 'Water under the serving counter', text: 'A slow leak under the serving counter makes the floor slippery.', category: 'plumbing', tech: 'wael', safety: 'possible', people: 120, disruption: 'partial', hours: 9, fix: 'Changed the worn drain seal and dried the area.', status: 'closed' },
  { room: 'Reading Hall', by: 'facility', days: 35, title: 'Two ceiling lights flicker', text: 'Two lights above the west desks flicker all the time.', category: 'electrical', tech: 'sami', people: 40, hours: 52, fix: 'Replaced two drivers.', status: 'closed' },
  { room: 'S110', by: 'omar', days: 33, title: 'Broken chairs in the back row', text: 'Three chairs in the back row have loose seats.', category: 'furniture', tech: 'wael', people: 3, hours: 96, fix: 'Tightened two chairs and replaced one.', status: 'closed' },
  { room: 'Computing Lab S210', item: 'workstation', by: 'aya', days: 30, title: 'No network on the first row', text: 'All stations in the first row lost the network.', category: 'network', tech: 'ghada', people: 10, disruption: 'partial', hours: 20, fix: 'Replaced a failed switch port and labelled the cables.', status: 'closed' },
  { room: 'E102', by: 'karim', days: 27, title: 'Air conditioning is very loud', text: 'The unit is so loud that students in the back cannot hear.', category: 'air_conditioning', tech: 'adel', people: 32, disruption: 'partial', hours: 70, fix: 'Cleaned the fan and replaced its bearing.', status: 'closed' },
  { room: 'Student Lounge', by: 'facility', days: 24, title: 'Loose socket near the window', text: 'The socket moves when a charger is plugged in and sparks once in a while.', category: 'electrical', tech: 'sami', safety: 'danger', people: 25, disruption: 'partial', hours: 3, fix: 'Switched off the circuit, replaced the socket and tested it.', status: 'closed' },
  { room: 'Networks Lab E301', item: 'network_rack', by: 'mohamed', days: 21, title: 'Rack fan stopped', text: 'The second rack is hot and its fan does not turn.', category: 'lab_equipment', tech: 'ghada', people: 30, disruption: 'partial', hours: 28, fix: 'Replaced the fan tray.', status: 'closed' },
  { room: 'Quiet Study Floor', by: 'facility', days: 18, title: 'Door closer slams', text: 'The door slams shut and disturbs everyone on the floor.', category: 'general', tech: 'wael', people: 50, hours: 110, fix: 'Adjusted the closer and added a stop.', status: 'closed' },
  { room: 'E101', item: 'projector', by: 'hana', days: 12, title: 'Projector image flickers', text: 'The image flickers every few seconds during lectures; reseating the HDMI cable did not help.', category: 'classroom_equipment', tech: 'ghada', people: 30, disruption: 'partial', hours: 24, fix: 'Replaced the HDMI cable and updated the projector firmware.', status: 'closed' },
  { room: 'Atrium', by: 'facility', days: 9, title: 'Cracked floor tile', text: 'One tile near the stairs is cracked and its edge is up.', category: 'general', tech: 'wael', safety: 'possible', people: 60, hours: 60, fix: 'Replaced the tile.', status: 'closed' },
  { room: 'S120', item: 'microphone', by: 'laila', days: 8, title: 'Microphone battery drains fast', text: 'The wireless microphone lasts under an hour on a full charge.', category: 'classroom_equipment', tech: 'ghada', people: 28, disruption: 'partial', hours: 45, fix: 'New battery pack; it lasted a full day in the test.', status: 'resolved' },
];
/** Work still open: the projector in E101 comes back a third time, which is a repeat fault. */
const OPEN: Item[] = [
  { room: 'E101', item: 'projector', by: 'karim', days: 5, title: 'Projector flickering again', text: 'Flicker is back, worse after about 20 minutes of use.', category: 'classroom_equipment', tech: 'ghada', people: 30, disruption: 'partial', status: 'assigned' },
  { room: 'Computing Lab S210', item: 'workstation', by: 'aya', days: 2, title: 'Four workstations will not boot', text: 'Stations 12 to 15 stop at a disk error on start-up.', category: 'lab_equipment', tech: 'ghada', people: 4, disruption: 'partial', status: 'in_progress' },
  { room: 'Seminar Room L301', by: 'facility', days: 1, title: 'Air conditioning does not cool', text: 'The room reaches 31 degrees by noon. It is marked unavailable until this is fixed.', category: 'air_conditioning', tech: 'adel', people: 30, disruption: 'stopped', status: 'in_progress' },
  { room: 'E101', item: 'projector', by: 'mohamed', days: 0.3, title: 'Projector shuts down', text: 'The projector switched itself off twice in the lab session; the fan sounds loud and it smells hot.', category: 'classroom_equipment', safety: 'possible', people: 30, disruption: 'stopped', soon: true, status: 'reviewed' },
  { room: 'Hall E201', by: 'hana', days: 0.1, title: 'Front row lights are off', text: 'The lights over the front row do not turn on.', category: 'electrical', people: 32, disruption: 'partial', status: 'reported' },
];

export async function seedMaintenance(d: { campus: Sql; ids: Record<string, string>; spaceIds: Record<string, string>; equipmentIds: Record<string, string>; spaces: { b: string; name: string; nameAr: string; kind: string }[]; staff: { key: string; fullName: string }[]; log: (m: string) => void }) {
  const { campus, ids, spaceIds, equipmentIds } = d;
  const techs = {} as Record<Tech, string>;
  for (const t of TECHNICIANS) {
    const [r] = await campus`insert into technicians (full_name, full_name_ar, trade, phone) values (${t.fullName}, ${t.fullNameAr}, ${t.trade}, ${t.phone}) returning id`;
    techs[t.key] = String(r!.id);
  }
  const now = Date.now();
  const HOUR = 3_600_000;
  for (const x of [...DONE, ...OPEN]) {
    const space = d.spaces.find((s) => s.name === x.room)!;
    const s = maintenanceScore({ safety: x.safety ?? 'none', affectedPeople: x.people ?? 0, disruption: x.disruption ?? 'none', spaceKind: space.kind, classWithinDay: !!x.soon });
    const created = now - x.days * 24 * HOUR;
    const end = Math.min(now - HOUR / 2, created + (x.hours ?? 0) * HOUR);
    const step = ['reported', 'reviewed', 'assigned', 'in_progress', 'resolved', 'closed'].indexOf(x.status);
    const span = (x.fix ? end : now) - created;
    // Reviewed, assigned and started within the first part of the time the work took.
    const at = (share: number) => new Date(created + span * share);
    const when = { reviewed: at(0.08), assigned: at(0.15), started: at(0.4), resolved: new Date(end), closed: new Date(Math.min(now - HOUR / 4, end + 20 * HOUR)) };
    const due = new Date(created + MAINTENANCE_TARGET_HOURS[s.priority as MaintenancePriority] * HOUR);
    const [t] = await campus`
      insert into maintenance_tickets (space_id, equipment_id, title, description, category, safety, affected_people, disruption, priority, score, score_parts, status, reported_by, technician_id,
        reviewed_at, reviewed_by, assigned_at, started_at, resolution, resolved_by, resolved_at, closed_at, closed_by, created_at, clock_from, due_at)
      values (${spaceIds[x.room]!}, ${x.item ? equipmentIds[x.item]! : null}, ${x.title}, ${x.text}, ${x.category}, ${x.safety ?? 'none'}, ${x.people ?? 0}, ${x.disruption ?? 'none'}, ${s.priority}, ${s.score}, ${JSON.stringify(s.parts)},
        ${x.status}, ${ids[x.by]!}, ${step >= 2 ? techs[x.tech!] : null}, ${step >= 1 ? when.reviewed : null}, ${step >= 1 ? ids.facility! : null}, ${step >= 2 ? when.assigned : null}, ${step >= 3 ? when.started : null},
        ${x.fix ?? null}, ${x.fix ? ids.facility! : null}, ${x.fix ? when.resolved : null}, ${step === 5 ? when.closed : null}, ${step === 5 ? ids[x.by]! : null}, ${new Date(created)}, ${new Date(created)}, ${due})
      returning id, number`;
    const event = (action: string, from: string | null, to: string, actor: string, time: Date, more: { text?: string; detail?: object } = {}) =>
      campus`insert into maintenance_events (ticket_id, actor_id, action, from_status, to_status, text, detail, created_at)
             values (${t!.id as string}, ${ids[actor]!}, ${action}, ${from}, ${to}, ${more.text ?? null}, ${JSON.stringify(more.detail ?? {})}, ${time})`;
    await event('reported', null, 'reported', x.by, new Date(created), { detail: { priority: s.priority, score: s.score } });
    if (step >= 1) await event('reviewed', 'reported', 'reviewed', 'facility', when.reviewed);
    if (step >= 2) {
      const w = TECHNICIANS.find((y) => y.key === x.tech)!;
      await event('assigned', 'reviewed', 'assigned', 'facility', when.assigned, { detail: { technician: w.fullName, technicianAr: w.fullNameAr } });
    }
    if (step >= 3) await event('started', 'assigned', 'in_progress', 'facility', when.started);
    if (step >= 4) await event('resolved', 'in_progress', 'resolved', 'facility', when.resolved, { text: x.fix });
    if (step >= 5) await event('closed', 'resolved', 'closed', x.by, when.closed);
    // Open urgent tickets go through the real Smart Alarm: the campus service sends this event when it starts.
    if (step < 4 && (s.priority === 'high' || s.priority === 'emergency')) {
      const place = { place: `${space.b} ${space.name}`, placeAr: `${space.b} ${space.nameAr}` };
      const id = crypto.randomUUID();
      await campus`insert into event_outbox (id, type, body) values (${id}, 'maintenance.urgent', ${JSON.stringify({
        id, type: 'maintenance.urgent', key: t!.id, occurredAt: new Date().toISOString(), severity: s.priority === 'emergency' ? 'critical' : 'high', spaceId: spaceIds[x.room]!, link: `/maintenance/${t!.id as string}`, ...place,
        params: { title: x.title, room: place.place, roomAr: place.placeAr, reference: maintenanceReference(Number(t!.number)), due: due.toISOString(), person: d.staff.find((p) => p.key === x.by)!.fullName },
      })})`;
    }
  }
  const room = d.spaces.find((s) => s.name === 'E101')!;
  const id = crypto.randomUUID();
  await campus`insert into event_outbox (id, type, body) values (${id}, 'maintenance.repeat_fault', ${JSON.stringify({
    id, type: 'maintenance.repeat_fault', key: `${spaceIds.E101!}:${equipmentIds.projector!}`, occurredAt: new Date().toISOString(), value: 3, spaceId: spaceIds.E101!, link: '/maintenance',
    place: `${room.b} E101`, placeAr: `${room.b} ${room.nameAr}`, params: { item: 'Projector', itemAr: 'جهاز عرض', room: `${room.b} E101`, roomAr: `${room.b} ${room.nameAr}`, count: 3, days: 30 },
  })})`;
  d.log(`${TECHNICIANS.length} technicians, ${DONE.length} finished and ${OPEN.length} open maintenance tickets (one repeat fault)`);
}
