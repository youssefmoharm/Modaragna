'use client';

import Link from 'next/link';
import { DoorClosed } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { Empty, ui } from '@/components/ui';
import { ResultTag, useLabText } from './parts';
import type { Attempt } from './types';

/** The attempt log. Only rows from a door reader are physical; the others are simulated and say so. */
export function AttemptLog({ items, incidentLinks }: { items: Attempt[]; incidentLinks: boolean }) {
  const { m, f } = useI18n();
  const t = useLabText();
  if (!items.length) return <Empty icon={<DoorClosed size={28} aria-hidden />} title={m.labs.noAttempts} />;
  return (
    <div className={ui.tableWrap} tabIndex={0}>
      <table className={ui.table}>
        <thead>
          <tr>
            <th>{m.labs.when}</th>
            <th>{m.labs.person}</th>
            <th>{m.labs.lab}</th>
            <th>{m.labs.result}</th>
            <th>{m.labs.rule}</th>
            <th>{m.labs.source}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((a) => (
            <tr key={a.id}>
              <td>{f.dateTime(a.attemptedAt)}</td>
              <td>
                <span className={ui.cellMain}>{a.rule === 'unknown_card' ? m.live.unknownCard : t.person(a.person)}</span>
                {a.userRole ? <span className={ui.cellSub}>{m.roles[a.userRole as 'instructor'] ?? a.userRole}</span> : null}
              </td>
              <td>{t.labName(a.buildingCode, a.spaceName, a.spaceNameAr)}</td>
              <td>
                <ResultTag decision={a.decision} />
              </td>
              <td>
                <span className={ui.cellMain}>{t.rule(a.rule)}</span>
                {a.incidentId && incidentLinks ? (
                  <span className={ui.cellSub}>
                    <Link href={`/incidents?open=${a.incidentId}`}>{m.labs.openIncident}</Link>
                  </span>
                ) : null}
              </td>
              <td>
                <span className={ui.cellMain}>{m.labs[`source_${a.source}`]}</span>
                {a.source === 'door_reader' ? null : <span className={ui.cellSub}>{m.labs.verifiedNo}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
