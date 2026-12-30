import type { ReactNode } from 'react';
import type { Tone } from './index';
import s from './flow.module.css';

export type FlowStep = { key: string; label: string; when?: string | null };

/** Where something stands in a fixed workflow. `at` is the index of the current step; `over` marks a finished flow. */
export function Flow({ steps, at, label, over }: { steps: FlowStep[]; at: number; label: string; over?: boolean }) {
  return (
    <ol className={s.flow} aria-label={label}>
      {steps.map((x, i) => (
        <li key={x.key} data-state={i < at || (over && i === at) ? 'done' : i === at ? 'now' : 'next'} aria-current={i === at ? 'step' : undefined}>
          <span>
            {x.label}
            {x.when && i <= at ? <time>{x.when}</time> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

export type TimelineItem = { key: string | number; what: ReactNode; tone?: Tone; who: ReactNode; text?: string | null; internal?: boolean; tag?: ReactNode };
export function Timeline({ items, label }: { items: TimelineItem[]; label: string }) {
  return (
    <ol className={s.timeline} aria-label={label}>
      {items.map((x) => (
        <li key={x.key} data-tone={x.tone}>
          <span className={s.what}>
            {x.what}
            {x.tag}
          </span>
          <span className={s.who}>{x.who}</span>
          {x.text ? (
            <p className={s.said} data-internal={x.internal || undefined} dir="auto">
              {x.text}
            </p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export function Facts({ items }: { items: { label: ReactNode; value: ReactNode; note?: ReactNode }[] }) {
  return (
    <dl className={s.facts}>
      {items.map((x, i) => (
        <div key={i}>
          <dt>{x.label}</dt>
          <dd>
            {x.value}
            {x.note ? <small>{x.note}</small> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** One question with every answer in view. */
export function Choices<T extends string>({ legend, name, value, options, onChange }: { legend: string; name: string; value: T; options: { value: T; label: string; tone?: 'bad' }[]; onChange: (v: T) => void }) {
  return (
    <fieldset className={s.choices}>
      <legend>{legend}</legend>
      <div>
        {options.map((o) => (
          <label key={o.value} data-tone={o.tone}>
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export { s as flow };
