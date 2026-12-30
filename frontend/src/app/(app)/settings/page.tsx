import type { Metadata } from 'next';
import type { AlarmCategory, AlertSettings, NotificationType } from '@modaragna/contracts';
import { getI18n } from '@/i18n/server';
import { getMe } from '@/lib/session';
import { serverFetch } from '@/lib/api-server';
import { pick } from '@/lib/pick';
import { PageHeader, Panel } from '@/components/ui';
import { AlertsForm, LanguageForm, PasswordForm, QuietForm, ThemeForm } from '@/components/account/settings-forms';
import { PushPanel } from '@/components/account/push-panel';
import type { PushInfo } from '@/lib/push';
import s from '../pages.module.css';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  const me = await getMe();
  const { m, locale } = await getI18n();
  const [prefs, quiet, push] = await Promise.all([
    serverFetch<{ items: { type: NotificationType; enabled: boolean; email: boolean; push: boolean }[] }>('notification', '/preferences'),
    serverFetch<{ settings: AlertSettings; categories: AlarmCategory[] }>('notification', '/alarms/settings'),
    serverFetch<PushInfo>('notification', '/push'),
  ]);
  return (
    <>
      <PageHeader title={m.settings.title} lead={m.settings.lead} />
      <div className={s.cols}>
        <div className={s.stack}>
          <Panel title={m.settings.password}>
            <PasswordForm />
          </Panel>
          <Panel title={m.settings.alerts} description={m.settings.alertsLead} id="alerts">
            <AlertsForm initial={prefs.items} />
          </Panel>
          <Panel title={m.push.title} description={m.push.lead} id="push">
            <PushPanel initial={push} />
          </Panel>
          <Panel title={m.alertPrefs.title} description={m.alertPrefs.lead} id="quiet">
            <QuietForm initial={quiet.settings} categories={quiet.categories} />
          </Panel>
        </div>
        <div className={s.stack}>
          <Panel title={m.settings.profile}>
            <dl className={s.stackSm} style={{ margin: 0 }}>
              <div>
                <dt className={s.small}>{m.settings.name}</dt>
                <dd style={{ margin: 0, fontWeight: 500 }}>{pick(locale, me.fullName, me.fullNameAr)}</dd>
              </div>
              <div>
                <dt className={s.small}>{m.settings.email}</dt>
                <dd style={{ margin: 0 }}><bdi dir="ltr">{me.email}</bdi></dd>
              </div>
              <div>
                <dt className={s.small}>{m.settings.role}</dt>
                <dd style={{ margin: 0 }}>{m.roles[me.role]}</dd>
              </div>
            </dl>
            <p className={s.muted} style={{ marginBlockStart: '1rem' }}>{m.settings.profileNote}</p>
          </Panel>
          <Panel title={m.settings.language} description={m.settings.languageLead}>
            <LanguageForm />
          </Panel>
          <Panel title={m.theme.title} description={m.theme.lead}>
            <ThemeForm />
          </Panel>
        </div>
      </div>
    </>
  );
}
