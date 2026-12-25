"use client";

import { useI18n } from "@/i18n/client";
import { fill } from "@/lib/format";
import { pick } from "@/lib/pick";
import { cx } from "@/components/ui";
import type {
  PriorityPart,
  Recommendations,
  RequestRoom,
  RoomRequest,
} from "./types";
import s from "./requests.module.css";

/** The score as a pill; 60 and above is shown as urgent. */
export function Score({ value }: { value: number }) {
  const { m } = useI18n();
  return (
    <span
      className={cx(s.score, value >= 60 && s.urgent)}
      style={{ ["--score" as string]: `${Math.min(100, value)}%` }}
      aria-label={fill(m.requests.priorityOf, { score: value })}
    >
      {value}
    </span>
  );
}

export function roomLabel(
  locale: "en" | "ar",
  r:
    | NonNullable<RequestRoom>
    | { name: string; nameAr: string | null; building: string },
) {
  return `${r.building} ${pick(locale, r.name, r.nameAr)}`;
}

export function whenText(
  m: ReturnType<typeof useI18n>["m"],
  r: Pick<RoomRequest, "kind" | "date" | "weekday" | "startTime" | "endTime">,
) {
  return r.kind === "one_off"
    ? fill(m.requests.whenOnce, {
        date: r.date ?? "",
        start: r.startTime,
        end: r.endTime,
      })
    : fill(m.requests.whenWeekly, {
        day: m.days[r.weekday],
        start: r.startTime,
        end: r.endTime,
      });
}

/** Every factor of the score with its points, so the number can be checked by hand. */
export function Breakdown({
  parts,
  total,
}: {
  parts: PriorityPart[];
  total: number;
}) {
  const { m } = useI18n();
  const detail = (p: PriorityPart) => {
    if (p.factor === "capacity" && p.detail.capacity !== null)
      return fill(m.requests.partDetail_capacity, {
        expected: String(p.detail.expected),
        capacity: String(p.detail.capacity),
      });
    if (p.factor === "academic")
      return m.requests[
        `purpose_${p.detail.purpose as "exam" | "lab" | "lecture" | "other"}`
      ];
    if (p.factor === "time")
      return fill(m.requests.partDetail_time, {
        hours: String(p.detail.hours),
      });
    return null;
  };
  return (
    <table className={s.breakdown}>
      <caption className="visually-hidden">{m.requests.howScored}</caption>
      <tbody>
        {parts.map((p) => (
          <tr key={p.factor} className={p.points === 0 ? s.zero : undefined}>
            <td>
              {m.requests[`part_${p.factor}`]}
              {detail(p) ? (
                <span className={s.noteBlock}>{detail(p)}</span>
              ) : null}
            </td>
            <td>+{p.points}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td>{m.requests.total}</td>
          <td>{total}</td>
        </tr>
      </tfoot>
    </table>
  );
}

/** Ranked rooms with the reasons for each, and what was left out and why. */
export function Suggestions({
  data,
  renderActions,
}: {
  data: Recommendations | null;
  renderActions?: (roomId: string) => React.ReactNode;
}) {
  const { m, locale } = useI18n();
  if (!data) return null;
  const excluded = Object.entries(data.excluded)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => fill(m.requests[`excl_${k}` as "excl_busy"] ?? k, { n }))
    .join(", ");
  return (
    <div className={s.stack}>
      {data.items.length === 0 ? (
        <p className={s.note}>{m.requests.suggestionsNone}</p>
      ) : (
        <ol className={s.suggestions}>
          {data.items.map((r) => (
            <li key={r.roomId} className={s.suggestion}>
              <div className={s.suggestionHead}>
                <span>{roomLabel(locale, r)}</span>
                <span className={s.note}>
                  {fill(m.requests.score, { score: r.score })}
                </span>
              </div>
              <ul className={s.why}>
                {r.reasons.map((x) => (
                  <li key={x.code}>
                    {fill(
                      m.requests[`why_${x.code}` as "why_free"] ?? x.code,
                      x.params,
                    )}
                  </li>
                ))}
              </ul>
              {renderActions ? (
                <div className={s.actions}>{renderActions(r.roomId)}</div>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      <p className={s.note}>
        {fill(m.requests.suggestionsHint, { considered: data.considered })}{" "}
        {excluded ? fill(m.requests.excluded, { list: excluded }) : null}
      </p>
    </div>
  );
}
