"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertTriangle, Inbox } from "lucide-react";
import { useI18n } from "@/i18n/client";
import { api, ApiError } from "@/lib/api-client";
import { fill } from "@/lib/format";
import { courseColor } from "@/lib/course-color";
import { pick } from "@/lib/pick";
import {
  Button,
  Empty,
  Field,
  Notice,
  Tag,
  Textarea,
  ui,
  type Tone,
} from "@/components/ui";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { useSubmit } from "@/components/ui/use-submit";
import { Breakdown, Score, Suggestions, roomLabel, whenText } from "./parts";
import type { Recommendations, RoomRequest } from "./types";
import page from "@/app/(app)/pages.module.css";
import s from "./requests.module.css";

const STATUS_TONE: Record<RoomRequest["status"], Tone> = {
  pending: "info",
  alternative_offered: "warn",
  approved: "ok",
  rejected: "bad",
  cancelled: "neutral",
};

export function StatusTag({ status }: { status: RoomRequest["status"] }) {
  const { m } = useI18n();
  return <Tag tone={STATUS_TONE[status]}>{m.requests[`status_${status}`]}</Tag>;
}

export function RequestList({
  items,
  admin,
  openId,
}: {
  items: RoomRequest[];
  admin: boolean;
  openId?: string;
}) {
  const { m, locale } = useI18n();
  const [open, setOpen] = useState<string | null>(
    openId && items.some((r) => r.id === openId) ? openId : null,
  );
  // A decided request leaves the list of waiting ones at the next refresh. Its last known state keeps
  // the pop-up there until the confirmation has been read.
  const [last, setLast] = useState<RoomRequest | null>(null);
  const listed = items.find((r) => r.id === open) ?? null;
  if (listed && listed !== last) setLast(listed);
  const current = listed ?? (last?.id === open ? last : null);

  return (
    <>
      {items.length === 0 ? (
        <Empty
          icon={<Inbox size={28} aria-hidden />}
          title={admin ? m.requests.emptyAdmin : m.requests.empty}
        />
      ) : (
      <div className={ui.tableWrap} tabIndex={0}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>{m.requests.priority}</th>
              <th>{m.requests.course}</th>
              {admin ? <th>{m.requests.requester}</th> : null}
              <th>{m.requests.when}</th>
              <th>{m.requests.room}</th>
              <th>{m.requests.reasonCategory}</th>
              <th>
                <span className="visually-hidden">{m.common.actions}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.id}>
                <td>
                  <Score value={r.priority} />
                </td>
                <td>
                  <span className={page.courseCode} style={courseColor(r.course?.code)}>{r.course?.code ?? "—"}</span>
                  <span className={ui.cellSub}>
                    {fill(m.requests.people, { n: r.expectedSize })}
                  </span>
                </td>
                {admin ? (
                  <td>
                    <span className={ui.cellMain}>
                      {pick(
                        locale,
                        r.requester.fullName,
                        r.requester.fullNameAr,
                      )}
                    </span>
                    <span className={ui.cellSub}>
                      {m.roles[r.requester.role as "instructor"]}
                    </span>
                  </td>
                ) : null}
                <td>
                  <span className={ui.cellMain}>{whenText(m, r)}</span>
                  <span className={ui.cellSub}>
                    {m.requests[`kind_${r.kind}`]}
                  </span>
                </td>
                <td>
                  <StatusTag status={r.status} />
                  <span className={ui.cellSub}>
                    {r.assignedRoom
                      ? fill(m.requests.assigned, {
                          room: roomLabel(locale, r.assignedRoom),
                        })
                      : r.offeredRoom
                        ? fill(m.requests.offered, {
                            room: roomLabel(locale, r.offeredRoom),
                          })
                        : r.requestedRoom
                          ? fill(m.requests.asked, {
                              room: roomLabel(locale, r.requestedRoom),
                            })
                          : r.currentRoom
                            ? fill(m.requests.current, {
                                room: roomLabel(locale, r.currentRoom),
                              })
                            : m.requests.noCurrent}
                  </span>
                </td>
                <td>
                  {r.emergency ? (
                    <Tag
                      tone="bad"
                      icon={<AlertTriangle size={12} aria-hidden />}
                    >
                      {m.requests.part_emergency}
                    </Tag>
                  ) : null}
                  <span className={ui.cellSub}>
                    {m.requests[`reason_${r.reasonCategory as "other"}`]}
                  </span>
                </td>
                <td>
                  <Button
                    size="small"
                    onClick={() => setOpen(r.id)}
                    aria-label={`${m.requests.open} ${r.course?.code ?? ""}`}
                  >
                    {m.requests.open}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
      {current ? (
        <RequestDetail
          key={current.id}
          request={current}
          admin={admin}
          settled={!listed}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </>
  );
}

function RequestDetail({
  request: r,
  admin,
  settled,
  onClose,
}: {
  request: RoomRequest;
  admin: boolean;
  /** No longer in the list on the page, so its details here are out of date. */
  settled: boolean;
  onClose: () => void;
}) {
  const { m, locale } = useI18n();
  const router = useRouter();
  const { busy, flash, setFlash, run } = useSubmit();
  const [recs, setRecs] = useState<Recommendations | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!admin || r.status !== "pending") return;
    api<{ recommendations: Recommendations | null }>(
      `/timetable/requests/${r.id}`,
      { background: true },
    )
      .then((d) => setRecs(d.recommendations))
      .catch(() => setRecs(null));
  }, [admin, r.id, r.status]);

  const act = async (path: string, body: unknown, okText: string) => {
    if (
      (await run(
        () =>
          api(`/timetable/requests/${r.id}/${path}`, { method: "POST", body }),
        okText,
      )) !== undefined
    )
      router.refresh();
  };
  // A refused booking comes back with other rooms that are free now; show those instead.
  const decide = (decision: "approve" | "offer_alternative", roomId: string) =>
    run(
      async () => {
        try {
          await api(`/timetable/requests/${r.id}/decision`, {
            method: "POST",
            body: { decision, roomId, note: note || null },
          });
        } catch (e) {
          const alternatives =
            e instanceof ApiError
              ? (
                  e.details as
                    | { alternatives?: Recommendations["items"] }
                    | undefined
                )?.alternatives
              : undefined;
          if (alternatives)
            setRecs({
              items: alternatives,
              considered: recs?.considered ?? 0,
              excluded: {},
            });
          throw e;
        }
        router.refresh();
      },
      decision === "approve" ? m.requests.approved : m.requests.offeredOk,
    );

  const title = fill(m.requests.detailTitle, { course: r.course?.code ?? "" });
  if (settled)
    return (
      <Dialog open onOpenChange={(o) => !o && onClose()} title={title}>
        <div className={s.stack}>
          <Notice tone={flash?.tone ?? "info"} live>
            {flash?.text ?? m.requests.moved}
          </Notice>
          <div className={s.actions}>
            <Button onClick={onClose}>{m.common.close}</Button>
          </div>
        </div>
      </Dialog>
    );

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      wide
    >
      <div className={s.formLayout}>
        <div className={s.stack}>
          {flash ? (
            <Notice tone={flash.tone} live>
              {flash.text}
            </Notice>
          ) : null}
          <div className={s.actions}>
            <StatusTag status={r.status} />
            {r.emergency ? (
              <Tag tone="bad" icon={<AlertTriangle size={12} aria-hidden />}>
                {m.requests.part_emergency}
              </Tag>
            ) : null}
          </div>
          <dl className={s.facts}>
            <dt>{m.requests.requester}</dt>
            <dd>
              {pick(locale, r.requester.fullName, r.requester.fullNameAr)} ·{" "}
              {m.roles[r.requester.role as "instructor"]}
            </dd>
            <dt>{m.requests.when}</dt>
            <dd>
              {whenText(m, r)} · {m.requests[`kind_${r.kind}`]}
            </dd>
            <dt>{m.requests.expectedSize}</dt>
            <dd>{r.expectedSize}</dd>
            <dt>{m.requests.roomKind}</dt>
            <dd>{m.requests[`roomKind_${r.roomKind}`]}</dd>
            <dt>{m.requests.room}</dt>
            <dd>
              {r.currentRoom
                ? fill(m.requests.current, {
                    room: `${roomLabel(locale, r.currentRoom)} (${r.currentRoom.capacity})`,
                  })
                : m.requests.noCurrent}
              {r.requestedRoom ? (
                <span className={s.noteBlock}>
                  {fill(m.requests.asked, {
                    room: roomLabel(locale, r.requestedRoom),
                  })}
                </span>
              ) : null}
              {r.offeredRoom ? (
                <span className={s.noteBlock}>
                  {fill(m.requests.offered, {
                    room: roomLabel(locale, r.offeredRoom),
                  })}
                </span>
              ) : null}
              {r.assignedRoom ? (
                <span className={s.noteBlock}>
                  {fill(m.requests.assigned, {
                    room: roomLabel(locale, r.assignedRoom),
                  })}
                </span>
              ) : null}
            </dd>
            {r.equipment.length ? (
              <>
                <dt>{m.requests.equipment}</dt>
                <dd>{r.equipment.join(", ")}</dd>
              </>
            ) : null}
            <dt>{m.requests.reasonCategory}</dt>
            <dd>
              {m.requests[`reason_${r.reasonCategory as "other"}`]} ·{" "}
              {m.requests[`purpose_${r.purpose as "other"}`]}
            </dd>
          </dl>
          <blockquote className={s.quote}>{r.reason}</blockquote>
          {r.notes ? (
            <blockquote className={s.quote}>{r.notes}</blockquote>
          ) : null}
          {r.decisionNote ? (
            <>
              <p className={s.note}>{m.requests.decisionNote}</p>
              <blockquote className={s.quote}>{r.decisionNote}</blockquote>
            </>
          ) : null}

          {!admin && r.status === "alternative_offered" ? (
            <div className={s.actions}>
              <Button
                variant="primary"
                busy={busy}
                onClick={() => act("accept", {}, m.requests.acceptedOk)}
              >
                {m.requests.accept}
              </Button>
              <Button
                busy={busy}
                onClick={() => act("cancel", {}, m.requests.withdrawn)}
              >
                {m.requests.decline}
              </Button>
            </div>
          ) : null}
          {!admin && r.status === "pending" ? (
            <div className={s.actions}>
              <Button
                busy={busy}
                onClick={() => act("cancel", {}, m.requests.withdrawn)}
              >
                {m.requests.withdraw}
              </Button>
            </div>
          ) : null}

          {admin && r.status === "pending" ? (
            <div className={s.stack}>
              <h3>{m.requests.decide}</h3>
              <Field
                label={m.requests.decisionNote}
                htmlFor="rq-note"
                optional={m.users.optional}
              >
                <Textarea
                  id="rq-note"
                  rows={2}
                  maxLength={1000}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </Field>
              <Suggestions
                data={recs}
                renderActions={(roomId) => (
                  <>
                    <Button
                      size="small"
                      variant="primary"
                      disabled={busy}
                      onClick={() => decide("approve", roomId)}
                    >
                      {m.requests.approveIn}
                    </Button>
                    <Button
                      size="small"
                      disabled={busy}
                      onClick={() => decide("offer_alternative", roomId)}
                    >
                      {m.requests.offer}
                    </Button>
                  </>
                )}
              />
              {rejecting ? (
                <div className={s.stack}>
                  <Field label={m.requests.rejectNote} htmlFor="rq-reject">
                    <Textarea
                      id="rq-reject"
                      rows={2}
                      minLength={5}
                      maxLength={1000}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </Field>
                  <div className={s.actions}>
                    <Button
                      variant="danger"
                      busy={busy}
                      disabled={note.trim().length < 5}
                      onClick={() =>
                        act(
                          "decision",
                          { decision: "reject", note },
                          m.requests.rejected,
                        )
                      }
                    >
                      {m.requests.rejectConfirm}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className={s.actions}>
                  <Button variant="ghost" onClick={() => setRejecting(true)}>
                    {m.requests.reject}
                  </Button>
                </div>
              )}
            </div>
          ) : null}
        </div>
        <aside className={s.side}>
          <h3>{m.requests.howScored}</h3>
          <Breakdown parts={r.priorityDetail.parts} total={r.priority} />
          <p className={s.note}>{m.requests.formula}</p>
        </aside>
      </div>
      <DialogActions>
        <Button onClick={onClose}>{m.common.close}</Button>
      </DialogActions>
    </Dialog>
  );
}
