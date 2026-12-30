import type { Metadata } from 'next';
import { Building2 } from 'lucide-react';
import { can } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { getMe } from '@/lib/session';
import { serverFetch, tryServerFetch } from '@/lib/api-server';
import type { TimetableSession, TwinBuilding } from '@/lib/types';
import { Empty, PageHeader, Panel } from '@/components/ui';
import { CampusMap, type MapBuilding, type MapOccupancy, type MapSpace } from '@/components/map/campus-map';

export const metadata: Metadata = { title: 'Campus map' };

/** Open to every role. Live counts and classes are added only for the roles whose permissions include them. */
export default async function MapPage({ searchParams }: { searchParams: Promise<{ building?: string }> }) {
  const me = await getMe();
  const sp = await searchParams;
  const { m } = await getI18n();
  const live = can(me.role, 'twin.read');
  const [buildings, spaces, sessions, twin] = await Promise.all([
    serverFetch<{ items: MapBuilding[] }>('campus', '/buildings'),
    serverFetch<{ items: MapSpace[] }>('campus', '/spaces'),
    can(me.role, 'timetable.read') && me.role !== 'administrator' ? tryServerFetch<{ items: TimetableSession[] }>('timetable', '/sessions') : null,
    live ? tryServerFetch<{ buildings: TwinBuilding[] }>('twin', '/map') : null,
  ]);
  const occupancy: MapOccupancy | null = twin ? Object.fromEntries(twin.buildings.map((b) => [b.id, { count: b.count, capacity: b.capacity, percent: b.percent, status: b.status }])) : null;
  return (
    <>
      <PageHeader title={m.campusMap.title} lead={m.campusMap.lead} />
      {buildings.items.length === 0 ? (
        <Panel>
          <Empty icon={<Building2 size={22} aria-hidden />} title={m.campusMap.none} />
        </Panel>
      ) : (
        <CampusMap
          buildings={buildings.items}
          spaces={spaces.items}
          sessions={sessions?.items ?? []}
          occupancy={occupancy}
          initial={buildings.items.find((b) => b.id === sp.building || b.code === sp.building)?.id ?? null}
          manage={me.role === 'administrator'}
        />
      )}
    </>
  );
}
