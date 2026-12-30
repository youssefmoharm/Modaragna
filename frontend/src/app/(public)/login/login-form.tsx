'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Building2, Check, Eye, EyeOff, FlaskConical, GraduationCap, LayoutDashboard, Presentation, ServerCog } from 'lucide-react';
import type { Role } from '@modaragna/contracts';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { useEarlyInput } from '@/lib/early-input';
import { Button, Field, Input, Notice } from '@/components/ui';
import { useErrorText } from '@/components/ui/use-error';
import s from '../auth.module.css';

/** Only same-site paths are accepted as a destination after signing in. */
function safeNext(next?: string) {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/';
}

const ROLE_ICON: Record<Role, typeof Eye> = {
  student: GraduationCap,
  instructor: Presentation,
  teaching_assistant: FlaskConical,
  administrator: LayoutDashboard,
  facility_manager: Building2,
  it_administrator: ServerCog,
};
const EMAIL = /^\S+@\S+\.\S+$/;

export function LoginForm({ next, demo }: { next?: string; demo: { email: string; role: Role }[] }) {
  const { m } = useI18n();
  const errorText = useErrorText();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wrong, setWrong] = useState<{ email?: string; password?: string }>({});
  useEarlyInput({ email: setEmail, password: setPassword });
  // Until the page's scripts run, a press would send the form as a plain page load and lose what was typed.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const submitRef = useRef<HTMLButtonElement>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = {
      email: !email.trim() ? m.auth.emailRequired : !EMAIL.test(email.trim()) ? m.auth.emailInvalid : undefined,
      password: password ? undefined : m.auth.passwordRequired,
    };
    setWrong(found);
    if (found.email || found.password) {
      document.getElementById(found.email ? 'email' : 'password')?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ user: { locale: 'en' | 'ar' } }>('/users/auth/login', { method: 'POST', body: { email, password } });
      document.cookie = `mod_locale=${res.user.locale}; path=/; max-age=31536000; samesite=lax`;
      window.location.assign(safeNext(next));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const picked = demo.find((d) => d.email === email);
  return (
    <>
      {demo.length ? (
        <section className={s.demo} aria-labelledby="demo-title">
          <div>
            <h2 id="demo-title">{m.auth.demoTitle}</h2>
            <p>{m.auth.demoBody}</p>
          </div>
          <ul className={s.roles}>
            {demo.map((d, i) => {
              const Icon = ROLE_ICON[d.role];
              const on = email === d.email;
              return (
                <li key={d.email}>
                  <button
                    type="button"
                    className={s.role}
                    data-role={i}
                    aria-pressed={on}
                    aria-labelledby={`role-${d.role}`}
                    aria-describedby={`lead-${d.role}`}
                    onClick={() => {
                      setEmail(d.email);
                      setPassword('Modaragna-2026');
                      setError(null);
                      setWrong({});
                      submitRef.current?.focus({ preventScroll: true });
                    }}
                  >
                    <span className={s.roleIcon} aria-hidden>
                      <Icon size={19} strokeWidth={1.75} />
                    </span>
                    <span className={s.roleText}>
                      <strong id={`role-${d.role}`}>{m.roles[d.role]}</strong>
                      <span id={`lead-${d.role}`}>{m.auth[`roleLead_${d.role}`]}</span>
                    </span>
                    {on ? <Check size={16} className={s.roleCheck} aria-hidden /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <p className={s.filled} aria-live="polite">
            {picked ? fill(m.auth.demoFilled, { role: m.roles[picked.role] }) : m.auth.or}
          </p>
        </section>
      ) : null}
      <form method="post" className={s.form} onSubmit={submit} noValidate>
        {error ? (
          <Notice tone="bad" live>
            {error}
          </Notice>
        ) : null}
        <Field label={m.auth.email} htmlFor="email" error={wrong.email}>
          <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => { setEmail(e.target.value); setWrong((w) => ({ ...w, email: undefined })); }} aria-invalid={!!wrong.email} aria-describedby={wrong.email ? 'email-error' : undefined} dir="ltr" />
        </Field>
        <Field label={m.auth.password} htmlFor="password" error={wrong.password}>
          <div className={s.passwordRow}>
            <Input
              id="password"
              type={show ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => { setPassword(e.target.value); setWrong((w) => ({ ...w, password: undefined })); }}
              aria-invalid={!!wrong.password}
              aria-describedby={wrong.password ? 'password-error' : undefined}
              dir="ltr"
            />
            <Button variant="ghost" size="icon" className={s.reveal} onClick={() => setShow((v) => !v)} aria-label={show ? m.auth.hidePassword : m.auth.showPassword} aria-pressed={show}>
              {show ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
            </Button>
          </div>
        </Field>
        <Button ref={submitRef} type="submit" variant="primary" busy={busy} disabled={!ready} className={s.submit}>
          {busy ? m.auth.submitting : m.auth.submit}
        </Button>
        <div className={s.links}>
          <Link href="/reset-password">{m.auth.forgot}</Link>
        </div>
      </form>
    </>
  );
}
