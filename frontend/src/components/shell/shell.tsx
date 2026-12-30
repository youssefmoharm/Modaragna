'use client';

import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import * as Dropdown from '@radix-ui/react-dropdown-menu';
import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Activity, BarChart3, BellRing, Bell, BookOpen, Building2, CalendarDays, Camera, Check, ChevronDown, ChevronRight, FileText, FlaskConical, Gauge, Hammer, HardHat, House, Inbox, Info, Languages,
  Layers, LogOut, Map, Menu, Megaphone, MessageSquareText,
  Mic, Moon, PanelLeft, Plug, QrCode, Search, Settings, ShieldCheck, Siren, SlidersHorizontal, Sun, Users, Wrench, X, Zap,
} from 'lucide-react';
import type { Role } from '@modaragna/contracts';
import { useI18n } from '@/i18n/client';
import { fill } from '@/lib/format';
import { Avatar, cx, ui } from '@/components/ui';
import { Tooltip } from '@/components/ui/tooltip';
import { NAV_COOKIE } from '@/lib/nav-state';
import { DETAIL_CRUMB, navFor, tabsFor } from './nav-items';
import { IdleGuard } from './idle-guard';
import { useLocaleSwitch } from './use-locale';
import { CommandPalette } from './palette';
import { LiveAlerts } from './alerts';
import { useTheme } from '@/components/theme/theme';
import { api } from '@/lib/api-client';
import { checkPush, turnOffPush } from '@/lib/push';
import p from './palette.module.css';
import s from './shell.module.css';

const ICONS: Record<string, typeof Bell> = {
  bell: Bell, settings: Settings, sun: Sun, calendar: CalendarDays, book: BookOpen, message: MessageSquareText,
  check: Check, qr: QrCode, mic: Mic, map: Map, file: FileText, zap: Zap, users: Users, building: Building2,
  camera: Camera, shield: ShieldCheck, sliders: SlidersHorizontal, layers: Layers, wrench: Wrench, inbox: Inbox, flask: FlaskConical, siren: Siren, chart: BarChart3, gauge: Gauge, home: House, hammer: Hammer, activity: Activity, alert: BellRing, plug: Plug, megaphone: Megaphone, hardhat: HardHat,
};

const FOLDED_KEY = 'mdr_nav_folded';

export type ShellUser = { fullName: string; fullNameAr: string | null; role: Role; email: string };

export function Shell({ user, unread: initialUnread, simulated, rail: initialRail, children }: { user: ShellUser; unread: number; simulated: boolean; rail: boolean; children: ReactNode }) {
  const { m, locale } = useI18n();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [rail, setRail] = useState(initialRail);
  const [unread, setUnread] = useState(initialUnread);
  const switchLocale = useLocaleSwitch();
  const name = locale === 'ar' && user.fullNameAr ? user.fullNameAr : user.fullName;
  const groups = navFor(user.role);
  // The longest matching href wins, so /campus/cameras does not also light up /campus.
  const allHrefs = groups.flatMap((g) => g.items.map((i) => i.href));
  const active = allHrefs.filter((h) => path === h || path.startsWith(`${h}/`)).sort((a, b) => b.length - a.length)[0];

  const activeGroup = groups.find((g) => g.items.some((i) => i.href === active));
  const activeItem = activeGroup?.items.find((i) => i.href === active);
  // A detail page that is also in the menu, such as the technicians, needs no second name.
  const detail = path === active ? undefined : DETAIL_CRUMB.find(([re]) => re.test(path))?.[1];

  // Folded groups are kept on this device. The group of the open page always stays unfolded.
  const [folded, setFolded] = useState<string[]>([]);
  useEffect(() => {
    try {
      setFolded(JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]') as string[]);
    } catch {
      /* nothing stored, or storage is off */
    }
  }, []);
  const toggleGroup = (label: string) => {
    const next = folded.includes(label) ? folded.filter((x) => x !== label) : [...folded, label];
    setFolded(next);
    try {
      localStorage.setItem(FOLDED_KEY, JSON.stringify(next));
    } catch {
      /* it still folds for this visit */
    }
  };

  // The server reads this cookie, so the sidebar is already the right width on the next load.
  const toggleRail = () => {
    setRail(!rail);
    document.cookie = `${NAV_COOKIE}=${rail ? 'full' : 'rail'}; path=/; max-age=31536000; samesite=lax`;
  };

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

  // Another person may have used this browser since push was turned on here.
  useEffect(() => void checkPush().catch(() => undefined), []);

  /** Leaving on purpose also stops push here. A session that ran out does not, or a phone would lose its alerts every day. */
  const signOut = async () => {
    await Promise.race([turnOffPush().catch(() => undefined), new Promise((r) => setTimeout(r, 3000))]);
    await endSession();
  };
  const endSession = async () => {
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
  // Phones get the role's main screens within thumb reach.
  const tabs = tabsFor(user.role);

  return (
    <div className={s.root} data-rail={rail}>
      <a href="#main" className="skip-link">
        {m.nav.skip}
      </a>
      <div className={s.scrim} data-open={open} onClick={() => setOpen(false)} aria-hidden />
      <nav className={cx('on-navy', s.nav)} data-open={open} aria-label={m.nav.main} id="app-nav">
        {brand}
        <div className={s.groups}>
          {groups.map((g) => {
            const current = g === activeGroup;
            const shown = rail || current || !folded.includes(g.label);
            return (
            <div className={s.group} key={g.label} data-current={current}>
              <button type="button" className={s.groupLabel} onClick={() => toggleGroup(g.label)} aria-expanded={shown} aria-controls={`nav-${g.label}`} disabled={current || rail}>
                <span>{m.nav[g.label]}</span>
                <ChevronDown size={14} aria-hidden />
              </button>
              <ul className={s.list} id={`nav-${g.label}`} hidden={!shown}>
                {g.items
                  .filter((item) => item.href !== '/notifications') // the bell in the top bar
                  .map((item) => {
                    const Icon = ICONS[item.icon] ?? FileText;
                    return (
                      <li key={item.href}>
                        <Tooltip label={m.nav[item.label]} on={rail} side={locale === 'ar' ? 'left' : 'right'}>
                          <Link href={item.href} className={s.link} aria-current={active === item.href ? 'page' : undefined}>
                            <i className={s.seat}>
                              <Icon size={17} strokeWidth={1.75} aria-hidden />
                            </i>
                            <span>{m.nav[item.label]}</span>
                          </Link>
                        </Tooltip>
                      </li>
                    );
                  })}
              </ul>
            </div>
            );
          })}
        </div>
        <div className={s.phoneTools}>
          {languageButton}
          {themeButton}
        </div>
        <div className={s.foot}>
          <Tooltip label={m.common.signOut} on={rail} side={locale === 'ar' ? 'left' : 'right'}>
            <button type="button" className={s.link} onClick={signOut}>
              <i className={s.seat}>
                <LogOut size={17} strokeWidth={1.75} aria-hidden className="flip-rtl" />
              </i>
              <span>{m.common.signOut}</span>
            </button>
          </Tooltip>
        </div>
      </nav>
      <div className={s.main}>
        <header className={cx('on-navy', s.topbar)}>
          <button type="button" className={s.menu} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="app-nav" aria-label={m.nav.menu}>
            {open ? <X size={22} aria-hidden /> : <Menu size={22} aria-hidden />}
          </button>
          <div className={s.topBrand}>{brand}</div>
          <button type="button" className={cx(s.tool, s.railToggle)} onClick={toggleRail} aria-expanded={!rail} aria-controls="app-nav" aria-label={rail ? m.nav.expand : m.nav.collapse} title={rail ? m.nav.expand : m.nav.collapse}>
            <PanelLeft size={18} aria-hidden className="flip-rtl" />
          </button>
          <nav className={cx(ui.crumbs, s.crumbs)} aria-label={m.nav.crumbs}>
            <ol>
              {activeGroup && activeItem ? (
                <Fragment>
                  <li>
                    <span>{m.nav[activeGroup.label]}</span>
                    <ChevronRight size={14} aria-hidden className="flip-rtl" />
                  </li>
                  <li>{detail ? <Link href={activeItem.href}>{m.nav[activeItem.label]}</Link> : <span aria-current="page">{m.nav[activeItem.label]}</span>}</li>
                  {detail ? (
                    <li>
                      <ChevronRight size={14} aria-hidden className="flip-rtl" />
                      <span aria-current="page">{m.nav[detail]}</span>
                    </li>
                  ) : null}
                </Fragment>
              ) : null}
            </ol>
          </nav>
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
            <Dropdown.Root modal={false} dir={locale === 'ar' ? 'rtl' : 'ltr'}>
              <Dropdown.Trigger className={s.account} aria-label={m.nav.accountMenu}>
                <Avatar name={name} />
                <span className={s.who}>
                  <strong>{name}</strong>
                  <span>{m.roles[user.role]}</span>
                </span>
                <ChevronDown size={15} aria-hidden />
              </Dropdown.Trigger>
              <Dropdown.Portal>
                <Dropdown.Content className={ui.menu} align="end" sideOffset={8}>
                  <div className={ui.menuHead}>
                    <Avatar name={name} />
                    <span>
                      <strong>{name}</strong>
                      <span>{user.email}</span>
                    </span>
                  </div>
                  <Dropdown.Separator className={ui.menuSep} />
                  <Dropdown.Item asChild className={ui.menuItem}>
                    <Link href="/settings">
                      <Settings size={16} aria-hidden />
                      {m.nav.settings}
                    </Link>
                  </Dropdown.Item>
                  <Dropdown.Item asChild className={ui.menuItem}>
                    <Link href="/notifications">
                      <Bell size={16} aria-hidden />
                      {m.nav.notifications}
                    </Link>
                  </Dropdown.Item>
                  <Dropdown.Separator className={ui.menuSep} />
                  <Dropdown.Item className={ui.menuItem} onSelect={() => void signOut()}>
                    <LogOut size={16} aria-hidden className="flip-rtl" />
                    {m.common.signOut}
                  </Dropdown.Item>
                </Dropdown.Content>
              </Dropdown.Portal>
            </Dropdown.Root>
          </div>
        </header>
        <main id="main" className={s.content} tabIndex={-1} aria-label={fill(m.nav.signedInAs, { name })}>
          {children}
          {simulated ? (
            <p className={cx('gutter', s.demo)}>
              <Info size={15} aria-hidden />
              {m.nav.simulated}
            </p>
          ) : null}
        </main>
        {tabs.length > 0 ? (
          <nav className={s.tabs} aria-label={m.nav.shortcuts}>
            {tabs.map((item) => {
              const Icon = ICONS[item.icon] ?? FileText;
              return (
                <Link key={item.href} href={item.href} aria-current={active === item.href ? 'page' : undefined}>
                  <i className={s.seat}>
                    <Icon size={20} strokeWidth={1.75} aria-hidden />
                  </i>
                  <span>{m.nav[item.label]}</span>
                </Link>
              );
            })}
          </nav>
        ) : null}
      </div>
      <IdleGuard onSignOut={signOut} onTimeout={endSession} />
      <CommandPalette role={user.role} open={searchOpen} onOpenChange={setSearchOpen} />
      <LiveAlerts onUnread={onUnread} />
    </div>
  );
}
