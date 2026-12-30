import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, CheckCircle2, Info, Loader2, OctagonAlert, Search } from 'lucide-react';
import { EmptyRow, HallRows } from '@/components/plan/hall';
import s from './ui.module.css';
import st from './stage.module.css';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type BtnProps = ComponentProps<'button'> & { variant?: Variant; size?: 'md' | 'small' | 'icon'; busy?: boolean };

export function Button({ variant = 'secondary', size = 'md', busy, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cx(s.btn, s[variant], size === 'small' && s.small, size === 'icon' && s.icon, className)}
    >
      {busy ? <Loader2 size={16} className={s.spin} aria-hidden /> : null}
      {children}
    </button>
  );
}

export function ButtonLink({
  variant = 'secondary',
  size = 'md',
  className,
  ...rest
}: ComponentProps<typeof Link> & { variant?: Variant; size?: 'md' | 'small' }) {
  return <Link {...rest} className={cx(s.btn, s[variant], size === 'small' && s.small, className)} />;
}

export function Field({
  label,
  hint,
  error,
  optional,
  htmlFor,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className={s.field}>
      <label className={s.label} htmlFor={htmlFor}>
        {label}
        {optional ? <small>({optional})</small> : null}
      </label>
      {children}
      {hint && !error ? (
        <p className={s.hint} id={`${htmlFor}-hint`}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className={s.fieldError} id={`${htmlFor}-error`} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Input({ className, ...rest }: ComponentProps<'input'>) {
  return <input {...rest} className={cx(s.input, className)} />;
}
export function Select({ className, ...rest }: ComponentProps<'select'>) {
  return <select {...rest} className={cx(s.input, className)} />;
}
export function Textarea({ className, ...rest }: ComponentProps<'textarea'>) {
  return <textarea {...rest} className={cx(s.input, className)} />;
}

export function Panel({
  title,
  description,
  actions,
  flush,
  children,
  className,
  id,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  flush?: boolean;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section className={cx(s.panel, className)} aria-labelledby={title && id ? `${id}-title` : undefined} id={id}>
      {title ? (
        <header className={s.panelHead}>
          <div>
            <h2 id={id ? `${id}-title` : undefined}>{title}</h2>
            {description ? <p>{description}</p> : null}
          </div>
          {actions ? <div className={s.pageActions}>{actions}</div> : null}
        </header>
      ) : null}
      <div className={flush ? s.panelFlush : s.panelBody}>{children}</div>
    </section>
  );
}

/**
 * The top of every screen. `hall` puts a hall with live figures beside the title (start pages),
 * `children` stand under the title, and `back` leads to the list this page was opened from.
 */
export function PageHeader({ title, lead, actions, back, hall, children }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode; back?: { href: string; label: string }; hall?: ReactNode; children?: ReactNode }) {
  const text = (
    <div className={st.text}>
      {back ? (
        <Link href={back.href} className={st.back}>
          <ArrowLeft size={14} aria-hidden className="flip-rtl" />
          {back.label}
        </Link>
      ) : null}
      <h1>{title}</h1>
      {lead ? <p>{lead}</p> : null}
    </div>
  );
  const buttons = actions ? <div className={st.actions}>{actions}</div> : null;
  return (
    <div className={cx('stage on-navy', st.stage)} data-hall={hall ? true : undefined}>
      {hall ? null : <HallRows className={st.rows} />}
      <div className={cx('gutter', st.inner)}>
        {hall ? (
          <>
            <div className={st.lead}>
              {text}
              {buttons}
              {children ? <div className={st.extra}>{children}</div> : null}
            </div>
            {hall}
          </>
        ) : (
          <>
            {text}
            {buttons}
            {children}
          </>
        )}
      </div>
    </div>
  );
}

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
export function Tag({ tone = 'neutral', icon, children }: { tone?: Tone; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={cx(s.tag, tone !== 'neutral' && s[`tag_${tone}`])}>
      {icon}
      {children}
    </span>
  );
}

const NOTICE_ICON = { ok: CheckCircle2, warn: AlertTriangle, bad: OctagonAlert, info: Info } as const;
export function Notice({ tone = 'info', children, live }: { tone?: keyof typeof NOTICE_ICON; children: ReactNode; live?: boolean }) {
  const Icon = NOTICE_ICON[tone];
  return (
    <div className={cx(s.notice, s[`notice_${tone}`])} role={live ? (tone === 'bad' ? 'alert' : 'status') : undefined}>
      <Icon size={16} aria-hidden />
      <div>{children}</div>
    </div>
  );
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={s.empty}>
      <span className={s.emptyHall} aria-hidden>
        <EmptyRow />
        {icon}
      </span>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

/** Keeps figures such as "11 / 14" in their written order inside Arabic text. */
export function Figure({ children }: { children: ReactNode }) {
  return typeof children === 'string' && /^[\d.,%/\s]+$/.test(children) ? <bdi dir="ltr">{children}</bdi> : <>{children}</>;
}

type StatProps = { label: ReactNode; value: ReactNode; note?: ReactNode; icon?: ReactNode; tone?: Tone; href?: string; percent?: number | null };
/** One key figure. A figure that needs a look (tone warn or bad) carries a coloured seat by its name. With href the whole card opens the screen the number comes from. */
export function Stat({ label, value, note, tone = 'info', href, percent }: StatProps) {
  // Nothing to look at when the count is zero, whatever it counts.
  const none = /^[0٠]$/.test(String(value));
  const body = (
    <>
      <span className={s.statLabel} data-tone={none ? undefined : tone}>{label}</span>
      <span className={s.statValue}>
        <Figure>{value}</Figure>
      </span>
      {percent !== undefined ? (
        <span className={s.statBar}>
          <Progress percent={percent ?? 0} />
        </span>
      ) : null}
      {note ? <span className={s.statNote}>{note}</span> : null}
    </>
  );
  return href ? (
    <Link href={href} className={s.stat}>
      {body}
    </Link>
  ) : (
    <div className={s.stat}>{body}</div>
  );
}

export function StatGrid({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className={s.statGrid} role={label ? 'group' : undefined} aria-label={label}>
      {children}
    </div>
  );
}

/** A share as a row of seats. Decorative: write the value next to it. */
export function Progress({ percent, tone, color }: { percent: number; tone?: 'ok' | 'warn' | 'bad'; color?: string }) {
  return (
    <span className={s.progress} data-tone={tone} aria-hidden>
      <span style={{ width: `${Math.min(100, Math.max(0, percent))}%`, background: color }} />
    </span>
  );
}

export function SearchField(props: ComponentProps<'input'>) {
  return (
    <span className={s.searchField}>
      <Search size={16} aria-hidden />
      <Input type="search" {...props} />
    </span>
  );
}

/** Initials in a seat beside a person's name. Titles such as "Dr." are left out. */
export function Avatar({ name }: { name: string }) {
  const parts = name.split(/\s+/).filter((x) => x && !x.endsWith('.'));
  const initials = [parts[0], parts.length > 1 ? parts[parts.length - 1] : undefined].map((x) => (x ? [...x][0] : '')).join('\u200c');
  return (
    <span className={s.avatar} aria-hidden>
      {initials}
    </span>
  );
}

export const ui = s;
export { cx };
