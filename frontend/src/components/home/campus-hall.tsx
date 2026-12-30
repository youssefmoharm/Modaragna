import { getI18n } from '@/i18n/server';
import { Hall, type SeatState } from '@/components/plan/hall';
import { fill } from '@/lib/format';
import { pick } from '@/lib/pick';

export type HallBuilding = { id: string; name: string; nameAr: string | null; people: number | null; capacity: number };

/** People in the counted shared areas right now, one tier per building. Buildings near their limit turn amber, then red. */
export async function CampusHall({ buildings }: { buildings: HallBuilding[] }) {
  const { m, f, locale } = await getI18n();
  const list = buildings.filter((b) => b.capacity > 0);
  const capacity = list.reduce((n, b) => n + b.capacity, 0);
  if (!capacity) return null;
  // A round number of places per seat keeps the hall at about 130 seats, whatever the campus size.
  const per = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((x) => capacity / x <= 140) ?? 1000;
  return (
    <Hall
      label={m.homes.occupancy}
      figure={f.number(list.reduce((n, b) => n + (b.people ?? 0), 0))}
      figureLabel={m.hall.onCampus}
      caption={fill(m.hall.campus, { n: f.number(per) })}
      tiers={list.map((b) => {
        const share = (b.people ?? 0) / b.capacity;
        const on: SeatState = share >= 1 ? 'bad' : share >= 0.8 ? 'warn' : 'on';
        const total = Math.max(1, Math.round(b.capacity / per));
        // Anyone at all lights a seat, and only a full building fills its tier.
        const lit = share >= 1 ? total : Math.min(total - (total > 1 ? 1 : 0), Math.ceil(share * total));
        return { key: b.id, label: pick(locale, b.name, b.nameAr), value: b.people === null ? '—' : `${f.number(b.people)} / ${f.number(b.capacity)}`, seats: Array.from({ length: total }, (_, i) => (i < lit ? on : 'off')) };
      })}
    />
  );
}
