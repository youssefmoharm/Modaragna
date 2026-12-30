'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ALARM_SEVERITIES, ALARM_SEVERITY_LABELS, ALARM_TEAMS, alarmCategoriesFor, severityRank, type AlarmAction, type AlarmSeverity, type AlarmTeam } from '@modaragna/contracts';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { pick } from '@/lib/pick';
import { Button, Field, Notice, Select, Textarea, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { flow } from '@/components/ui/flow';
import { useSubmit } from '@/components/ui/use-submit';
import type { Alarm, AlarmPerson } from './types';

type Act = AlarmAction['action'];
const ORDER: Act[] = ['acknowledge', 'investigate', 'resolve', 'close', 'reopen', 'assign', 'escalate', 'note'];
const MIN: Partial<Record<Act, number>> = { note: 3, escalate: 5, resolve: 5, reopen: 5 };

export function AlarmActions({ alarm, allowed, people }: { alarm: Alarm; allowed: Act[]; people: NonNullable<AlarmPerson>[] }) {
  const { m, locale } = useI18n();
  const t = m.alarms;
  const router = useRouter();
  const { busy, flash, setFlash, run } = useSubmit();
  // The new state of the alarm replaces these buttons; until it is here they do not answer.
  const [loading, startLoading] = useTransition();
  const higher = ALARM_SEVERITIES.filter((x) => severityRank(x) > severityRank(alarm.severity));
  const [act, setAct] = useState<Act | null>(null);
  const [text, setText] = useState('');
  const [team, setTeam] = useState<AlarmTeam>(alarm.assignedTeam ?? 'administrator');
  const [userId, setUserId] = useState('');
  const [severity, setSeverity] = useState<AlarmSeverity>('critical');
  const list = ORDER.filter((a) => allowed.includes(a) && (a !== 'escalate' || higher.length > 0));
  const teams = ALARM_TEAMS.filter((r) => alarmCategoriesFor(r).includes(alarm.category));

  const send = async (body: object) => {
    const r = await run(() => api(`/notifications/alarms/${alarm.id}/actions`, { method: 'POST', body }), t.done);
    if (r === undefined) return;
    setAct(null);
    startLoading(() => router.refresh());
  };
  const start = (a: Act) => {
    // One tap is enough to say "I have seen it".
    if (a === 'acknowledge' || a === 'investigate') return void send({ action: a });
    setFlash(null);
    setText('');
    setUserId('');
    setSeverity(higher[0] ?? 'critical');
    setTeam(alarm.assignedTeam && teams.includes(alarm.assignedTeam) ? alarm.assignedTeam : teams[0]!);
    setAct(a);
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void send({ action: act, text: text.trim() || null, ...(act === 'assign' ? { team, userId: userId || null } : {}), ...(act === 'escalate' ? { severity } : {}) });
  };
  const min = act ? (MIN[act] ?? 0) : 0;
  return (
    <div className={flow.steps}>
      {flash && !act ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
      {alarm.status === 'closed' ? <p className={ui.hint}>{t.noAction}</p> : null}
      <div className={flow.actions}>
        {list.map((a, i) => (
          <Button key={a} variant={i === 0 && a !== 'note' ? 'primary' : 'secondary'} busy={busy && !act && i === 0} disabled={loading} onClick={() => start(a)}>
            {t[`act_${a}`]}
          </Button>
        ))}
      </div>
      {act ? (
        <Dialog open onOpenChange={(o) => !o && setAct(null)} title={t[`act_${act}`]} description={t[`lead_${act}`]}>
          <form method="post" className={flow.steps} onSubmit={submit}>
            {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
            {act === 'assign' ? (
              <div className={ui.formRow}>
                <Field label={t.team} htmlFor="aa-team">
                  <Select id="aa-team" value={team} onChange={(e) => (setTeam(e.target.value as AlarmTeam), setUserId(''))}>
                    {teams.map((r) => <option key={r} value={r}>{m.roles[r]}</option>)}
                  </Select>
                </Field>
                <Field label={t.person} htmlFor="aa-user">
                  <Select id="aa-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
                    <option value="">{t.anyPerson}</option>
                    {people.filter((p) => p.role === team).map((p) => <option key={p.id} value={p.id}>{pick(locale, p.fullName, p.fullNameAr)}</option>)}
                  </Select>
                </Field>
              </div>
            ) : null}
            {act === 'escalate' ? (
              <Field label={t.severity} htmlFor="aa-sev">
                <Select id="aa-sev" value={severity} onChange={(e) => setSeverity(e.target.value as AlarmSeverity)}>
                  {higher.map((x) => <option key={x} value={x}>{ALARM_SEVERITY_LABELS[locale][x]}</option>)}
                </Select>
              </Field>
            ) : null}
            <Field label={act === 'resolve' ? t.resolution : act === 'escalate' || act === 'reopen' ? t.reason : t.text} htmlFor="aa-text" optional={min ? undefined : m.common.optional}>
              <Textarea id="aa-text" rows={3} required={min > 0} minLength={min || undefined} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
            <DialogActions>
              <Button variant="ghost" onClick={() => setAct(null)}>{m.common.cancel}</Button>
              <Button type="submit" variant="primary" busy={busy}>{t[`act_${act}`]}</Button>
            </DialogActions>
          </form>
        </Dialog>
      ) : null}
    </div>
  );
}
