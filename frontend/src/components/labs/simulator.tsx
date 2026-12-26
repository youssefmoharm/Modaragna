'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Field, Input, Notice, Select } from '@/components/ui';
import { useSubmit } from '@/components/ui/use-submit';
import { campusIso, SeverityTag, useLabText } from './parts';
import type { Lab, PersonOption, Rule, Severity } from './types';
import s from './labs.module.css';

type Result = {
  attempt: { decision: 'allowed' | 'denied'; rule: Rule };
  incident: { id: string; severity: Severity; attemptCount: number } | null;
};

/** IT: run the access rules for anyone, at any time within a week, exactly as a reader would. */
export function Simulator({ labs, people }: { labs: Lab[]; people: PersonOption[] }) {
  const { m, locale } = useI18n();
  const t = useLabText();
  const router = useRouter();
  const { busy, flash, run } = useSubmit();
  const [form, setForm] = useState({ userId: '', spaceId: '', at: '' });
  const [result, setResult] = useState<Result | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResult(null);
    const r = await run(() =>
      api<Result>('/campus/lab-access/simulate', {
        method: 'POST',
        body: { userId: form.userId, spaceId: form.spaceId, ...(form.at ? { at: campusIso(form.at) } : {}) },
      }),
    );
    if (r) {
      setResult(r);
      router.refresh();
    }
  };
  return (
    <div className={s.stack}>
      <form method="post" className={`${s.form} ${s.simForm}`} onSubmit={submit}>
        <Field label={m.labs.person} htmlFor="sim-person">
          <Select id="sim-person" required value={form.userId} onChange={set('userId')}>
            <option value="">{m.labs.choosePerson}</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {`${locale === 'ar' && p.fullNameAr ? p.fullNameAr : p.fullName} · ${m.roles[p.role as 'instructor']}`}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={m.labs.lab} htmlFor="sim-lab">
          <Select id="sim-lab" required value={form.spaceId} onChange={set('spaceId')}>
            <option value="">{m.labs.chooseLab}</option>
            {labs.map((l) => (
              <option key={l.id} value={l.id}>
                {t.labName(l.building, l.name, l.nameAr)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={m.labs.simAt} htmlFor="sim-at" optional={m.users.optional}>
          <Input id="sim-at" type="datetime-local" value={form.at} onChange={set('at')} />
        </Field>
        <Button type="submit" variant="primary" busy={busy}>
          {m.labs.simRun}
        </Button>
      </form>
      {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
      {result ? (
        <Notice tone={result.attempt.decision === 'allowed' ? 'ok' : 'bad'} live>
          {fill(result.attempt.decision === 'allowed' ? m.labs.attemptAllowed : m.labs.attemptDenied, { rule: t.rule(result.attempt.rule) })}
          {result.incident ? (
            <span className={s.row}>
              <SeverityTag severity={result.incident.severity} />
              <Link href={`/incidents?open=${result.incident.id}`}>{m.labs.openIncident}</Link>
            </span>
          ) : null}
        </Notice>
      ) : null}
    </div>
  );
}
