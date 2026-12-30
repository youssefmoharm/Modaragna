'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ALARM_CATEGORY_LABELS, ALARM_SEVERITIES, ALARM_SEVERITY_LABELS, ALARM_TEAMS, ALARM_TYPE_LABELS, alarmCategoriesFor, type AlarmSeverity, type AlarmTeam } from '@modaragna/contracts';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Field, Input, Notice, Select, Tag, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { flow } from '@/components/ui/flow';
import { useSubmit } from '@/components/ui/use-submit';
import { SeverityTag } from './parts';
import type { Rule } from './types';
import s from './alarms.module.css';

type Form = { enabled: boolean; severity: AlarmSeverity; thresholds: Record<AlarmSeverity, string>; roles: AlarmTeam[]; escalates: boolean; minutes: string; escalateTo: AlarmTeam[] };
const EMPTY: Record<AlarmSeverity, string> = { low: '', medium: '', high: '', critical: '' };

export function RulesTable({ items, canEdit }: { items: Rule[]; canEdit: boolean }) {
  const { m, f, locale } = useI18n();
  const t = m.alarms;
  const router = useRouter();
  const { busy, flash, setFlash, run } = useSubmit();
  const [rule, setRule] = useState<Rule | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const and = new Intl.ListFormat(locale === 'ar' ? 'ar' : 'en', { type: 'conjunction' });
  const teams = (list: AlarmTeam[]) => (list.length ? and.format(list.map((r) => m.roles[r])) : t.onlyInvolved);
  const unit = (r: Rule) => (r.type === 'occupancy.over_threshold' ? t.unit_percent : t.unit_count);
  const edit = (r: Rule) => {
    setFlash(null);
    setRule(r);
    setForm({
      enabled: r.enabled, severity: r.severity, roles: r.roles, escalates: r.escalateAfterMinutes !== null, minutes: String(r.escalateAfterMinutes ?? 30), escalateTo: r.escalateTo,
      thresholds: { ...EMPTY, ...Object.fromEntries(Object.entries(r.thresholds ?? {}).map(([k, v]) => [k, String(v)])) },
    });
  };
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((x) => (x ? { ...x, [k]: v } : x));
  const toggle = (k: 'roles' | 'escalateTo', r: AlarmTeam) => form && set(k, form[k].includes(r) ? form[k].filter((y) => y !== r) : [...form[k], r]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rule || !form) return;
    const thresholds = Object.fromEntries(Object.entries(form.thresholds).filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)]));
    const r = await run(() =>
      api(`/notifications/alarms/rules/${rule.type}`, {
        method: 'PUT',
        body: { enabled: form.enabled, severity: form.severity, thresholds: rule.thresholds ? thresholds : null, roles: form.roles, escalateAfterMinutes: form.escalates ? Number(form.minutes) : null, escalateTo: form.escalates ? form.escalateTo : [] },
      }),
    );
    if (r === undefined) return;
    setRule(null);
    router.refresh();
  };
  const boxes = (k: 'roles' | 'escalateTo', label: string) => (
    <fieldset className={flow.choices}>
      <legend>{label}</legend>
      <div>
        {ALARM_TEAMS.filter((r) => rule && alarmCategoriesFor(r).includes(rule.category)).map((r) => (
          <label key={r}>
            <input type="checkbox" checked={!!form?.[k].includes(r)} onChange={() => toggle(k, r)} />
            {m.roles[r]}
          </label>
        ))}
      </div>
    </fieldset>
  );
  return (
    <>
      <div className={ui.tableWrap} tabIndex={0}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th>{t.rule}</th>
              <th>{t.severity}</th>
              <th>{t.tells}</th>
              <th>{t.escalation}</th>
              <th>{m.common.status}</th>
              {canEdit ? <th><span className="visually-hidden">{m.common.actions}</span></th> : null}
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.type} className={r.enabled ? undefined : s.off}>
                <td>
                  <span className={ui.cellMain}>{ALARM_TYPE_LABELS[locale][r.type]}</span>
                  <span className={ui.cellSub}>{ALARM_CATEGORY_LABELS[locale][r.category]}{r.changedAt ? ` · ${fill(t.changedAt, { when: f.relative(r.changedAt) })}` : ''}</span>
                </td>
                <td>
                  {r.thresholds ? (
                    <span className={ui.cellSub}>{ALARM_SEVERITIES.filter((x) => r.thresholds![x] !== undefined).map((x) => `${ALARM_SEVERITY_LABELS[locale][x]} ≥ ${f.number(r.thresholds![x]!)}`).join(' · ')} {unit(r)}</span>
                  ) : (
                    <SeverityTag severity={r.severity} locale={locale} />
                  )}
                </td>
                <td>{teams(r.roles)}</td>
                <td>{r.escalateAfterMinutes === null ? t.never : fill(t.escalateAfter, { time: f.span(r.escalateAfterMinutes), team: teams(r.escalateTo) })}</td>
                <td><Tag tone={r.enabled ? 'ok' : 'neutral'}>{r.enabled ? t.ruleOn : t.ruleOff}</Tag></td>
                {canEdit ? <td><Button size="small" onClick={() => edit(r)} aria-label={`${t.editRule}: ${ALARM_TYPE_LABELS[locale][r.type]}`}>{m.common.edit}</Button></td> : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rule && form ? (
        <Dialog open onOpenChange={(o) => !o && setRule(null)} title={ALARM_TYPE_LABELS[locale][rule.type]} description={ALARM_CATEGORY_LABELS[locale][rule.category]}>
          <form method="post" className={flow.steps} onSubmit={save}>
            {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
            <label className={ui.checkbox}><input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />{t.enabled}</label>
            {rule.thresholds ? (
              <fieldset className={flow.choices}>
                <legend>{`${t.thresholds} (${unit(rule)})`}</legend>
                <div className={s.thresholds}>
                  {ALARM_SEVERITIES.map((x) => (
                    <Field key={x} label={ALARM_SEVERITY_LABELS[locale][x]} htmlFor={`ru-${x}`}>
                      <Input id={`ru-${x}`} type="number" min={0} max={1000} value={form.thresholds[x]} onChange={(e) => set('thresholds', { ...form.thresholds, [x]: e.target.value })} />
                    </Field>
                  ))}
                </div>
                <p className={ui.hint}>{t.thresholdsHint}</p>
              </fieldset>
            ) : (
              <Field label={t.severity} htmlFor="ru-sev" hint={rule.gradedBySource ? t.graded : undefined}>
                <Select id="ru-sev" value={form.severity} onChange={(e) => set('severity', e.target.value as AlarmSeverity)}>
                  {ALARM_SEVERITIES.map((x) => <option key={x} value={x}>{ALARM_SEVERITY_LABELS[locale][x]}</option>)}
                </Select>
              </Field>
            )}
            {boxes('roles', t.rolesField)}
            <label className={ui.checkbox}><input type="checkbox" checked={form.escalates} onChange={(e) => set('escalates', e.target.checked)} />{t.escalateField}</label>
            {form.escalates ? (
              <>
                <Field label={t.minutes} htmlFor="ru-min"><Input id="ru-min" type="number" min={1} max={10080} required value={form.minutes} onChange={(e) => set('minutes', e.target.value)} style={{ maxWidth: '9rem' }} /></Field>
                {boxes('escalateTo', t.escalateTo)}
              </>
            ) : null}
            <DialogActions>
              <Button variant="ghost" onClick={() => setRule(null)}>{m.common.cancel}</Button>
              <Button type="submit" variant="primary" busy={busy}>{m.common.save}</Button>
            </DialogActions>
          </form>
        </Dialog>
      ) : null}
    </>
  );
}
