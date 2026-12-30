import type { Metadata } from 'next';
import { getI18n } from '@/i18n/server';
import { Notice } from '@/components/ui';
import { DEMO_ROLES } from '../demo-roles';
import { AuthFrame } from '../auth-frame';
import { LoginForm } from './login-form';
import s from '../auth.module.css';

export const metadata: Metadata = { title: 'Sign in' };

const DEMO_EMAIL: Record<(typeof DEMO_ROLES)[number], string> = {
  student: 'ahmed.ali@modaragna.edu',
  instructor: 'hana.mostafa@modaragna.edu',
  teaching_assistant: 'mohamed.reda@modaragna.edu',
  administrator: 'admin@modaragna.edu',
  facility_manager: 'facility@modaragna.edu',
  it_administrator: 'it@modaragna.edu',
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { m } = await getI18n();
  const showDemo = process.env.DEMO_ACCOUNTS !== 'false';
  return (
    <AuthFrame>
      <div>
        <h1>{m.auth.signInTitle}</h1>
        <p className={s.lead}>{m.auth.signInLead}</p>
      </div>
      {sp.expired ? <Notice tone="warn">{m.auth.expired}</Notice> : null}
      {sp.signedOut ? <Notice tone="ok">{m.auth.signedOut}</Notice> : null}
      <LoginForm next={sp.next} demo={showDemo ? DEMO_ROLES.map((role) => ({ email: DEMO_EMAIL[role], role })) : []} />
    </AuthFrame>
  );
}
