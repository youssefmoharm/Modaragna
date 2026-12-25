'use client';

import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Activity, BarChart3, Bell, BookOpen, Building2, CalendarDays, Camera, Check, FileText, FlaskConical, Gauge, Hammer, House, Inbox, Info, Languages,
  Layers, LogOut, Map, Menu, MessageSquareText,
  Mic, Moon, QrCode, Search, Settings, ShieldCheck, Siren, SlidersHorizontal, Sun, Users, Wrench, X, Zap,
} from 'lucide-react';
import type { Role } from '@modaragna/contracts';
import { useI18n } from '@/i18n/client';
import { fill } from '@/lib/format';
import { Avatar } from '@/components/ui';
import { navFor } from './nav-items';
import { IdleGuard } from './idle-guard';
import { useLocaleSwitch } from './use-locale';
import { CommandPalette } from './palette';
import { LiveAlerts } from './alerts';
import { useTheme } from '@/components/theme/theme';
import { api } from '@/lib/api-client';
import p from './palette.module.css';
import s from './shell.module.css';

const ICONS: Record<string, typeof Bell> = {
  bell: Bell, settings: Settings, sun: Sun, calendar: CalendarDays, book: BookOpen, message: MessageSquareText,
  check: Check, qr: QrCode, mic: Mic, map: Map, file: FileText, zap: Zap, users: Users, building: Building2,
  camera: Camera, shield: ShieldCheck, sliders: SlidersHorizontal, layers: Layers, wrench: Wrench, inbox: Inbox, flask: FlaskConical, siren: Siren, chart: BarChart3, gauge: Gauge, home: House, hammer: Hammer, activity: Activity,
};

export type ShellUser = { fullName: string; fullNameAr: string | null; role: Role; email: string };

export function Shell({ user, unread: initialUnread, simulated, children }: { user: ShellUser; unread: number; simulated: boolean; children: ReactNode }) {
  const { m, locale } = useI18n();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(initialUnread);
  const switchLocale = useLocaleSwitch();
  const name = locale === 'ar' && user.fullNameAr ? user.fullNameAr : user.fullName;
  const groups = navFor(user.role);
  // The longest matching href wins, so /campus/cameras does not also light up /campus.
  const allHrefs = groups.flatMap((g) => g.items.map((i) => i.href));
  const active = allHrefs.filter((h) => path === h || path.startsWith(`${h}/`)).sort((a, b) => b.length - a.length)[0];

  useEffect(() => setOpen(false), [path]);
  useEffect(() => {
    setUnread(initialUnread);
  }, [initialUnread]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [isMac, setIsMac] = useState(false);
  useEffect(() => setIsMac(/Mac|iPhone|iPad/.test(navigator.platform)), []);
  const onUnread = useCallback((n: number) => setUnread(n), []);
  const { resolved, setChoice } = useTheme();
  const toggleTheme = () => setChoice(resolved === 'dark' ? 'light' : 'dark');

  const signOut = async () => {
    await api('/users/auth/logout', { method: 'POST' }).catch(() => undefined);
    window.location.assign('/login?signedOut=1');
  };

  const brand = (
    <Link href="/" className={s.brand}>
      <span className={s.mark}>
        <Image src="/mark.png" alt="" width={160} height={89} priority />
      </span>
      <span className={s.brandText}>
        <strong>{locale === 'ar' ? m.common.appNameAr : m.common.appName}</strong>
        <span>{locale === 'ar' ? m.common.appName : m.common.appNameAr}</span>
      </span>
    </Link>
  );

  const themeLabel = resolved === 'dark' ? m.theme.toLight : m.theme.toDark;
  const themeButton = (
    <button type="button" className={s.tool} onClick={toggleTheme} aria-label={themeLabel} title={themeLabel}>
      {resolved === 'dark' ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
    </button>
  );
  const languageButton = (
    <button type="button" className={s.tool} onClick={switchLocale} aria-label={m.nav.languageLabel} lang={locale === 'ar' ? 'en' : 'ar'}>
      <Languages size={18} aria-hidden />
      {m.nav.language}
    </button>
  );
  // Phones get the role's main screens within thumb reach; the menu still holds everything.
  const tabs = groups.filter((g) => g.label !== 'groupAccount').flatMap((g) => g.items).slice(0, 5);

  return (
    <div className={s.root}>
      <a href="#main" className="skip-link">
        {m.nav.skip}
      </a>
      <div className={s.scrim} data-open={open} onClick={() => setOpen(false)} aria-hidden />
      <nav className={s.nav} data-open={open} aria-label={m.nav.main} id="app-nav">
        {brand}
        <div className={s.groups}>
          {groups.map((g) => (
            <div className={s.group} key={g.label}>
              <div className={s.groupLabel}>{m.nav[g.label]}</div>
              <ul className={s.list}>
                {g.items
                  .filter((item) => item.href !== '/notifications') // the bell in the top bar
                  .map((item) => {
                    const Icon = ICONS[item.icon] ?? FileText;
                    return (
                      <li key={item.href}>
                        <Link href={item.href} className={s.link} aria-current={active === item.href ? 'page' : undefined}>
                          <Icon size={19} strokeWidth={1.75} aria-hidden />
                          {m.nav[item.label]}
                        </Link>
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
        </div>
        <div className={s.phoneTools}>
          {languageButton}
          {themeButton}
        </div>
        <div className={s.foot}>
          <Avatar name={name} />
          <div className={s.who}>
            <strong>{name}</strong>
            <span>{m.roles[user.role]}</span>
          </div>
          <button type="button" className={s.signOut} onClick={signOut} aria-label={m.common.signOut} title={m.common.signOut}>
            <LogOut size={18} aria-hidden className="flip-rtl" />
          </button>
        </div>
      </nav>
      <div className={s.main}>
        <header className={s.topbar}>
          <button type="button" className={s.menu} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="app-nav" aria-label={m.nav.menu}>
            {open ? <X size={22} aria-hidden /> : <Menu size={22} aria-hidden />}
          </button>
          <div className={s.topBrand}>{brand}</div>
          <button type="button" className={p.trigger} onClick={() => setSearchOpen(true)} aria-label={m.palette.open} aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}>
            <Search size={18} aria-hidden />
            <span>{m.palette.placeholder}</span>
            <kbd className={p.kbd} aria-hidden>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
          </button>
          <div className={s.tools}>
            <div className={s.wideTools}>
              {languageButton}
              {themeButton}
            </div>
            <Link href="/notifications" className={s.tool} aria-label={`${m.nav.notifications} ${unread}`} aria-current={active === '/notifications' ? 'page' : undefined}>
              <Bell size={19} aria-hidden />
              {unread > 0 ? <span className={s.count}>{unread > 99 ? '99+' : unread}</span> : null}
            </Link>
          </div>
        </header>
        <main id="main" className={s.content} tabIndex={-1} aria-label={fill(m.nav.signedInAs, { name })}>
          {children}
          {simulated ? (
            <p className={s.demo}>
              <Info size={15} aria-hidden />
              {m.nav.simulated}
            </p>
          ) : null}
        </main>
        {tabs.length > 2 ? (
          <nav className={s.tabs} aria-label={m.nav.shortcuts}>
            {tabs.map((item) => {
              const Icon = ICONS[item.icon] ?? FileText;
              return (
                <Link key={item.href} href={item.href} aria-current={active === item.href ? 'page' : undefined}>
                  <Icon size={21} strokeWidth={1.75} aria-hidden />
                  <span>{m.nav[item.label]}</span>
                </Link>
              );
            })}
          </nav>
        ) : null}
      </div>
      <IdleGuard onSignOut={signOut} />
      <CommandPalette role={user.role} open={searchOpen} onOpenChange={setSearchOpen} />
      <LiveAlerts onUnread={onUnread} />
    </div>
  );
}
