'use client';

import { useState } from 'react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import type { Messages } from '@/i18n/en';
import { Button, Field, Notice, Panel, Textarea, ui } from '@/components/ui';
import { useErrorText } from '@/components/ui/use-error';
import s from './ask.module.css';

const INTENTS = ['available_labs', 'busiest_building', 'urgent_requests', 'lab_violations', 'alternative_room', 'overcrowded_next_week'] as const;
type Intent = (typeof INTENTS)[number];
type Row = Record<string, string | number | null>;
type Answer = {
  intent: Intent | null;
  status: 'answered' | 'no_data' | 'forbidden' | 'not_understood' | 'needs_detail';
  summary: { key: string; params: Record<string, string | number> };
  rows: Row[];
  source: { route: string; rule: string } | null;
  suggestions: Intent[];
};
type A = Messages['assist'];

/** Which columns each answer shows, and how a cell reads. Arabic names are used where the record has one. */
const COLUMNS: Record<Intent, [keyof A, string, 'num' | 'pct' | 'text'][]> = {
  available_labs: [['col_room', 'room', 'text'], ['col_capacity', 'capacity', 'num']],
  busiest_building: [['col_building', 'building', 'text'], ['col_time', 'timePercent', 'pct'], ['col_fill', 'seatFillPercent', 'pct']],
  urgent_requests: [['col_priority', 'priority', 'num'], ['col_course', 'course', 'text'], ['col_person', 'person', 'text'], ['col_when', 'when', 'text']],
  lab_violations: [['col_room', 'room', 'text'], ['col_denied', 'denied', 'num'], ['col_incidents', 'openIncidents', 'num']],
  alternative_room: [['col_room', 'room', 'text'], ['col_capacity', 'capacity', 'num'], ['col_score', 'score', 'num']],
  overcrowded_next_week: [['col_date', 'date', 'text'], ['col_course', 'course', 'text'], ['col_room', 'room', 'text'], ['col_expected', 'expected', 'num'], ['col_capacity', 'capacity', 'num'], ['col_suggestion', 'suggestion', 'text']],
};

export function OpsAssistant() {
  const { m, f, locale } = useI18n();
  const a = m.assist;
  const errorText = useErrorText();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<(Answer & { question: string; at: number })[]>([]);

  const ask = async (text = q) => {
    if (text.trim().length < 3) return setError(a.tooShort);
    setBusy(true);
    setError(null);
    try {
      const r = await api<Answer>('/timetable/assistant/ask', { method: 'POST', body: { question: text.trim() } });
      setAnswers((h) => [{ ...r, question: text.trim(), at: Date.now() }, ...h].slice(0, 10));
      setQ('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const cell = (row: Row, key: string, kind: 'num' | 'pct' | 'text') => {
    const ar = row[`${key}Ar`];
    const v = locale === 'ar' && typeof ar === 'string' && ar ? ar : row[key];
    if (v === null || v === undefined || v === '') return '—';
    if (kind === 'num') return f.number(Number(v));
    if (kind === 'pct') return `${f.number(Number(v))}%`;
    return String(v);
  };
  const params = (p: Record<string, string | number>) =>
    Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === 'number' ? f.number(v) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? f.date(v) : v]));

  const view = (x: (typeof answers)[number]) => {
    const text =
      x.status === 'forbidden' ? a.forbidden : x.status === 'not_understood' ? a.not_understood : fill((a as Record<string, string>)[x.summary.key] ?? '', params(x.summary.params));
    const cols = x.intent ? COLUMNS[x.intent] : [];
    return (
      <section key={x.at} className={s.answer} aria-live="polite">
        <p className={s.question} dir="auto">{x.question}</p>
        {x.status === 'forbidden' ? <Notice tone="warn">{text}</Notice> : <p className={s.answerText}>{text}</p>}
        {x.status === 'not_understood' ? (
          <ul className={s.examples}>
            {x.suggestions.map((i) => (
              <li key={i}>
                <button type="button" className={s.example} disabled={busy} onClick={() => void ask(a[`ex_${i}`])}>
                  {a[`ex_${i}`]}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {x.status === 'needs_detail' && x.rows.length ? (
          <ul className={s.examples}>
            {x.rows.map((r, i) => (
              <li key={i}>
                <button type="button" className={s.example} disabled={busy} onClick={() => void ask(fill(a.altFor, { name: cell(r, 'person', 'text') }))}>
                  {cell(r, 'person', 'text')}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {x.status === 'answered' && x.rows.length ? (
          <div className={ui.tableWrap} tabIndex={0}>
            <table className={ui.table}>
              <thead>
                <tr>
                  {cols.map(([label, key, kind]) => (
                    <th key={key} className={kind === 'text' ? undefined : ui.num}>
                      {a[label]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {x.rows.map((r, i) => (
                  <tr key={i}>
                    {cols.map(([, key, kind]) => (
                      <td key={key} className={kind === 'text' ? undefined : ui.num}>
                        {key === 'date' && typeof r.date === 'string' ? `${f.date(r.date)} ${r.time ?? ''}` : cell(r, key, kind)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {x.source ? (
          <p className={s.sources}>
            <span>
              {a.source}: <code>{x.source.route}</code>
            </span>
            <span>
              {a.rule}: {(a as Record<string, string>)[`rule_${x.source.rule}`] ?? x.source.rule}
            </span>
          </p>
        ) : null}
      </section>
    );
  };

  return (
    <div className={s.layout}>
      <div className={s.main}>
        <form
          method="post"
          className={s.form}
          onSubmit={(e) => {
            e.preventDefault();
            void ask();
          }}
        >
          <Field label={a.question} htmlFor="aq" error={error ?? undefined}>
            <Textarea
              id="aq"
              value={q}
              rows={2}
              maxLength={300}
              placeholder={a.placeholder}
              dir="auto"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void ask();
                }
              }}
            />
          </Field>
          <div className={s.formFoot}>
            <span />
            <Button type="submit" variant="primary" busy={busy}>
              {a.ask}
            </Button>
          </div>
        </form>
        {answers.map(view)}
      </div>
      <div className={s.main}>
        <Panel title={a.examples} flush>
          <ul className={s.examples}>
            {INTENTS.map((i) => (
              <li key={i}>
                <button type="button" className={s.example} disabled={busy} onClick={() => void ask(a[`ex_${i}`])}>
                  {a[`ex_${i}`]}
                </button>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title={a.how}>
          <p>{a.howText}</p>
        </Panel>
      </div>
    </div>
  );
}
