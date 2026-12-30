import type { Metadata } from "next";
import { CircleCheck, CircleX, Inbox, TriangleAlert } from 'lucide-react';
import Link from "next/link";
import { getI18n } from "@/i18n/server";
import { requireRole } from "@/lib/session";
import { serverFetch } from "@/lib/api-server";
import type { TimetableSession } from "@/lib/types";
import { Notice, PageHeader, Panel, Stat, StatGrid, ui } from "@/components/ui";
import { NewRequest } from "@/components/requests/new-request";
import { RequestList } from "@/components/requests/request-list";
import type { RoomRequest } from "@/components/requests/types";
import s from "../pages.module.css";

export const metadata: Metadata = { title: "Room requests" };

const FILTERS = ["open", "approved", "rejected", "all"] as const;

export default async function RequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; open?: string; sent?: string }>;
}) {
  const me = await requireRole(
    "instructor",
    "teaching_assistant",
    "administrator",
  );
  const { m, f } = await getI18n();
  const sp = await searchParams;

  if (me.role === "administrator") {
    const status = (FILTERS as readonly string[]).includes(sp.status ?? "")
      ? (sp.status as (typeof FILTERS)[number])
      : "open";
    const [{ items }, all] = await Promise.all([
      serverFetch<{ items: RoomRequest[] }>(
        "timetable",
        `/requests?status=${status}`,
      ),
      serverFetch<{ items: RoomRequest[] }>(
        "timetable",
        "/requests?status=all",
      ),
    ]);
    const count = (fn: (r: RoomRequest) => boolean) =>
      f.number(all.items.filter(fn).length);
    const open = (r: RoomRequest) =>
      r.status === "pending" || r.status === "alternative_offered";
    return (
      <>
        <PageHeader title={m.requests.title} lead={m.requests.leadAdmin} />
        <div className={s.stack}>
          <StatGrid>
            <Stat label={m.requests.statOpen} icon={<Inbox size={17} />} value={count(open)} />
            <Stat
              label={m.requests.statUrgent} icon={<TriangleAlert size={17} />} tone="warn"
              value={count((r) => open(r) && r.priority >= 60)}
            />
            <Stat
              label={m.requests.statApproved} icon={<CircleCheck size={17} />} tone="ok"
              value={count((r) => r.status === "approved")}
            />
            <Stat
              label={m.requests.statRejected} icon={<CircleX size={17} />} tone="neutral"
              value={count((r) => r.status === "rejected")}
            />
          </StatGrid>
          <nav
            className={ui.segmented}
            aria-label={m.requests.title}
            style={{ justifySelf: "start" }}
          >
            {FILTERS.map((x) => (
              <Link
                key={x}
                href={`/requests?status=${x}`}
                aria-current={x === status ? "page" : undefined}
              >
                {m.requests[`filter_${x}`]}
              </Link>
            ))}
          </nav>
          <Panel flush>
            <RequestList items={items} admin openId={sp.open} />
          </Panel>
        </div>
      </>
    );
  }

  const [{ items }, courses, sessions, spaces, buildings, equipment] =
    await Promise.all([
      serverFetch<{ items: RoomRequest[] }>("timetable", "/requests"),
      serverFetch<{
        items: {
          id: string;
          code: string;
          title: string;
          titleAr: string | null;
          enrolled: number;
        }[];
      }>("user", "/courses"),
      serverFetch<{ items: TimetableSession[] }>("timetable", "/sessions"),
      serverFetch<{
        items: {
          id: string;
          name: string;
          nameAr: string | null;
          buildingCode: string;
          kind: string;
          capacity: number;
          status: string;
        }[];
      }>("campus", "/spaces?kind=teaching"),
      serverFetch<{
        items: {
          id: string;
          code: string;
          name: string;
          nameAr: string | null;
        }[];
      }>("campus", "/buildings"),
      serverFetch<{
        items: {
          id: string;
          code: string;
          name: string;
          nameAr: string | null;
        }[];
      }>("campus", "/equipment"),
    ]);
  return (
    <>
      <PageHeader
        title={m.requests.title}
        lead={m.requests.leadMine}
        actions={
          courses.items.length ? (
            <NewRequest
              role={me.role as "instructor" | "teaching_assistant"}
              courses={courses.items}
              sessions={sessions.items}
              rooms={spaces.items}
              buildings={buildings.items}
              equipment={equipment.items}
            />
          ) : null
        }
      />
      <div className={s.stack}>
        {sp.sent ? (
          <Notice tone="ok" live>
            {m.requests.submitted}
          </Notice>
        ) : null}
        <Panel flush>
          <RequestList items={items} admin={false} openId={sp.open} />
        </Panel>
      </div>
    </>
  );
}
