"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useI18n } from "@/i18n/client";
import { api } from "@/lib/api-client";
import { WEEK } from "@/lib/clock";
import { pick } from "@/lib/pick";
import type { TimetableSession, Weekday } from "@/lib/types";
import {
  Button,
  Field,
  Input,
  Notice,
  Select,
  Textarea,
  ui,
} from "@/components/ui";
import { Dialog, DialogActions } from "@/components/ui/dialog";
import { useSubmit } from "@/components/ui/use-submit";
import { Suggestions, roomLabel } from "./parts";
import type { Recommendations } from "./types";
import s from "./requests.module.css";

type CourseOpt = {
  id: string;
  code: string;
  title: string;
  titleAr: string | null;
  enrolled: number;
};
type RoomOpt = {
  id: string;
  name: string;
  nameAr: string | null;
  buildingCode: string;
  kind: string;
  capacity: number;
  status: string;
};
type BuildingOpt = {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
};
type EquipmentOpt = {
  id: string;
  code: string;
  name: string;
  nameAr: string | null;
};

const REASONS = [
  "too_small",
  "room_unavailable",
  "change_room",
  "specific_room",
  "equipment",
  "other",
] as const;
const PURPOSES = ["lecture", "exam", "lab", "other"] as const;

function tomorrow() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function NewRequest({
  role,
  courses,
  sessions,
  rooms,
  buildings,
  equipment,
}: {
  role: "instructor" | "teaching_assistant";
  courses: CourseOpt[];
  sessions: TimetableSession[];
  rooms: RoomOpt[];
  buildings: BuildingOpt[];
  equipment: EquipmentOpt[];
}) {
  const { m, locale } = useI18n();
  const router = useRouter();
  const { busy, flash, setFlash, run } = useSubmit();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"one_off" | "permanent">("one_off");
  const [courseId, setCourseId] = useState(courses[0]?.id ?? "");
  const [sessionId, setSessionId] = useState("");
  const [date, setDate] = useState(tomorrow());
  const [weekday, setWeekday] = useState<Weekday>("sun");
  const [startTime, setStart] = useState("10:00");
  const [endTime, setEnd] = useState("11:30");
  const [size, setSize] = useState(courses[0]?.enrolled || 30);
  const [roomKind, setRoomKind] = useState<"classroom" | "laboratory" | "any">(
    "classroom",
  );
  const [buildingId, setBuildingId] = useState("");
  const [roomId, setRoomId] = useState("");
  const [needs, setNeeds] = useState<string[]>([]);
  const [suggest, setSuggest] = useState<Recommendations | null>(null);

  const courseSessions = useMemo(
    () => sessions.filter((x) => x.courseId === courseId),
    [sessions, courseId],
  );
  const isTa = role === "teaching_assistant";
  const roomChoices = rooms.filter(
    (r) =>
      r.kind !== "shared_area" &&
      (!isTa || r.kind !== "laboratory") &&
      (roomKind === "any" || r.kind === roomKind),
  );

  const pickCourse = (id: string) => {
    setCourseId(id);
    setSessionId("");
    const c = courses.find((x) => x.id === id);
    if (c?.enrolled) setSize(c.enrolled);
  };
  const pickSession = (id: string) => {
    setSessionId(id);
    const x = sessions.find((y) => y.id === id);
    if (x) {
      setWeekday(x.weekday);
      setStart(x.startTime);
      setEnd(x.endTime);
    }
  };

  // Rooms that fit, refreshed as the form changes. Only the time, size, type and equipment matter.
  useEffect(() => {
    if (
      !open ||
      startTime >= endTime ||
      size < 1 ||
      (kind === "permanent" && !sessionId)
    ) {
      setSuggest(null);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      api<Recommendations>("/timetable/requests/preview", {
        method: "POST",
        background: true,
        signal: ctrl.signal,
        body: {
          sessionId: sessionId || null,
          date: kind === "one_off" ? date : null,
          weekday: kind === "permanent" ? weekday : null,
          startTime,
          endTime,
          expectedSize: size,
          roomKind,
          equipment: needs,
          preferredBuildingId: buildingId || null,
        },
      })
        .then(setSuggest)
        .catch(() => setSuggest(null));
    }, 350);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [
    open,
    kind,
    sessionId,
    date,
    weekday,
    startTime,
    endTime,
    size,
    roomKind,
    needs,
    buildingId,
  ]);

  return (
    <>
      <Button
        variant="primary"
        onClick={() => {
          setFlash(null);
          setOpen(true);
        }}
      >
        <Plus size={16} aria-hidden />
        {m.requests.new}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={m.requests.newTitle}
        description={m.requests.newLead}
        wide
      >
        <form
          method="post"
          className={s.formLayout}
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const ok = await run(() =>
              api("/timetable/requests", {
                method: "POST",
                body: {
                  kind,
                  courseId,
                  sessionId: sessionId || null,
                  date: kind === "one_off" ? date : null,
                  weekday: kind === "permanent" ? weekday : null,
                  startTime,
                  endTime,
                  expectedSize: size,
                  roomKind,
                  requestedRoomId: roomId || null,
                  preferredBuildingId: buildingId || null,
                  equipment: needs,
                  reasonCategory: String(fd.get("reasonCategory")),
                  purpose: String(fd.get("purpose")),
                  emergency: fd.get("emergency") === "on",
                  reason: String(fd.get("reason")),
                  notes: String(fd.get("notes") || "") || null,
                },
              }),
            );
            if (ok) {
              setOpen(false);
              router.push("/requests?sent=1");
              router.refresh();
            }
          }}
        >
          <div className={ui.formGrid}>
            {flash ? (
              <Notice tone={flash.tone} live>
                {flash.text}
              </Notice>
            ) : null}
            <div
              className={`${ui.segmented} ${s.start}`}
              role="group"
              aria-label={m.requests.kind}
            >
              {(["one_off", "permanent"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  onClick={() => setKind(k)}
                >
                  {m.requests[`kind_${k}`]}
                </button>
              ))}
            </div>
            <div className={ui.formRow}>
              <Field label={m.requests.course} htmlFor="rq-course">
                <Select
                  id="rq-course"
                  value={courseId}
                  onChange={(e) => pickCourse(e.target.value)}
                  required
                >
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} · {pick(locale, c.title, c.titleAr)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={m.requests.session} htmlFor="rq-session">
                <Select
                  id="rq-session"
                  value={sessionId}
                  onChange={(e) => pickSession(e.target.value)}
                  required={kind === "permanent"}
                >
                  {kind === "one_off" ? (
                    <option value="">{m.requests.sessionNone}</option>
                  ) : (
                    <option value="" disabled>
                      —
                    </option>
                  )}
                  {courseSessions.map((x) => (
                    <option key={x.id} value={x.id}>
                      {m.days[x.weekday]} {x.startTime}–{x.endTime}
                      {x.room
                        ? ` · ${x.room.building} ${pick(locale, x.room.name, x.room.nameAr)}`
                        : ""}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className={ui.formRow}>
              {kind === "one_off" ? (
                <Field label={m.requests.date} htmlFor="rq-date">
                  <Input
                    id="rq-date"
                    type="date"
                    value={date}
                    min={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => setDate(e.target.value)}
                    required
                  />
                </Field>
              ) : (
                <Field label={m.requests.weekday} htmlFor="rq-day">
                  <Select
                    id="rq-day"
                    value={weekday}
                    onChange={(e) => setWeekday(e.target.value as Weekday)}
                  >
                    {WEEK.map((d) => (
                      <option key={d} value={d}>
                        {m.days[d]}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              <Field label={m.requests.start} htmlFor="rq-start">
                <Input
                  id="rq-start"
                  type="time"
                  value={startTime}
                  onChange={(e) => setStart(e.target.value)}
                  required
                />
              </Field>
              <Field label={m.requests.end} htmlFor="rq-end">
                <Input
                  id="rq-end"
                  type="time"
                  value={endTime}
                  onChange={(e) => setEnd(e.target.value)}
                  required
                />
              </Field>
            </div>
            <div className={ui.formRow}>
              <Field label={m.requests.expectedSize} htmlFor="rq-size">
                <Input
                  id="rq-size"
                  type="number"
                  min={1}
                  max={2000}
                  value={size}
                  onChange={(e) => setSize(Number(e.target.value))}
                  required
                />
              </Field>
              <Field
                label={m.requests.roomKind}
                htmlFor="rq-kind"
                hint={isTa ? m.requests.taNoLabs : undefined}
              >
                <Select
                  id="rq-kind"
                  value={roomKind}
                  onChange={(e) => {
                    setRoomKind(e.target.value as typeof roomKind);
                    setRoomId("");
                  }}
                >
                  <option value="classroom">
                    {m.requests.roomKind_classroom}
                  </option>
                  {isTa ? null : (
                    <option value="laboratory">
                      {m.requests.roomKind_laboratory}
                    </option>
                  )}
                  {isTa ? null : (
                    <option value="any">{m.requests.roomKind_any}</option>
                  )}
                </Select>
              </Field>
            </div>
            <div className={ui.formRow}>
              <Field label={m.requests.building} htmlFor="rq-building">
                <Select
                  id="rq-building"
                  value={buildingId}
                  onChange={(e) => setBuildingId(e.target.value)}
                >
                  <option value="">{m.requests.anyBuilding}</option>
                  {buildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.code} · {pick(locale, b.name, b.nameAr)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={m.requests.specificRoom} htmlFor="rq-room">
                <Select
                  id="rq-room"
                  value={roomId}
                  onChange={(e) => setRoomId(e.target.value)}
                >
                  <option value="">{m.requests.anyRoom}</option>
                  {roomChoices.map((r) => (
                    <option key={r.id} value={r.id}>
                      {roomLabel(locale, {
                        name: r.name,
                        nameAr: r.nameAr,
                        building: r.buildingCode,
                      })}{" "}
                      ({r.capacity})
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {equipment.length ? (
              <fieldset className={s.fieldset}>
                <legend className={ui.label}>{m.requests.equipment}</legend>
                <div className={s.checks}>
                  {equipment.map((e) => (
                    <label key={e.id} className={ui.checkbox}>
                      <input
                        type="checkbox"
                        checked={needs.includes(e.code)}
                        onChange={(ev) =>
                          setNeeds((n) =>
                            ev.target.checked
                              ? [...n, e.code]
                              : n.filter((x) => x !== e.code),
                          )
                        }
                      />
                      {pick(locale, e.name, e.nameAr)}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <div className={ui.formRow}>
              <Field label={m.requests.reasonCategory} htmlFor="rq-why">
                <Select
                  id="rq-why"
                  name="reasonCategory"
                  defaultValue="too_small"
                >
                  {REASONS.map((r) => (
                    <option key={r} value={r}>
                      {m.requests[`reason_${r}`]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={m.requests.purpose} htmlFor="rq-purpose">
                <Select id="rq-purpose" name="purpose" defaultValue="lecture">
                  {PURPOSES.map((p) => (
                    <option key={p} value={p}>
                      {m.requests[`purpose_${p}`]}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field
              label={m.requests.reason}
              htmlFor="rq-reason"
              hint={m.requests.reasonHint}
            >
              <Textarea
                id="rq-reason"
                name="reason"
                rows={3}
                minLength={10}
                maxLength={1000}
                required
              />
            </Field>
            <label className={ui.checkbox}>
              <input type="checkbox" name="emergency" />
              {m.requests.emergency}
            </label>
            <p className={s.note}>{m.requests.emergencyHint}</p>
            <Field
              label={m.requests.notes}
              htmlFor="rq-notes"
              optional={m.users.optional}
            >
              <Textarea id="rq-notes" name="notes" rows={2} maxLength={1000} />
            </Field>
            <DialogActions>
              <Button onClick={() => setOpen(false)}>{m.common.cancel}</Button>
              <Button type="submit" variant="primary" busy={busy}>
                {m.requests.submit}
              </Button>
            </DialogActions>
          </div>
          <aside
            className={s.side}
            aria-live="polite"
            aria-label={m.requests.suggestions}
          >
            <h3>{m.requests.suggestions}</h3>
            <Suggestions data={suggest} />
          </aside>
        </form>
      </Dialog>
    </>
  );
}
