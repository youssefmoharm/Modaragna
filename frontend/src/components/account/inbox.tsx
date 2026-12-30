'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Activity, AlertTriangle, ArrowRight, Bell, BellRing, CalendarClock, DoorOpen, FileText, FlaskConical, Inbox as InboxIcon, Megaphone, Users, Video, Wrench, Zap, type LucideIcon } from 'lucide-react';
import { renderNotification } from '@modaragna/contracts';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { campusDate } from '@/lib/clock';
import { fill } from '@/lib/format';
import { isHighPriority } from '@/lib/notification-kind';
import type { NotificationItem } from '@/lib/types';
import { Button, Empty, Notice, Select, Tag, ui } from '@/components/ui';
import { Drawer } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';
import n from './account.module.css';

const ICON: Record<string, LucideIcon> = {
  camera_offline: Video,
  minutes_ready: FileText,
  energy_recommendation: Zap,
  occupancy_forecast_high: Users,
  timetable_change: CalendarClock,
  room_request: InboxIcon,
  lab_access_alert: DoorOpen,
  lab_access_grant: FlaskConical,
  maintenance: Wrench,
  pattern_alert: Activity,
  smart_alarm: BellRing,
  announcement: Megaphone,
};

export function MarkAllRead() {
  const { m } = useI18n();
  const router = useRouter();
  const { busy, run } = useSubmit();
  return (
    <Button busy={busy} onClick={async () => { if (await run(() => api('/notifications/read-all', { method: 'POST' }))) router.refresh(); }}>
      {m.inbox.markAll}
    </Button>
  );
}

export function Inbox({ items, filter }: { items: NotificationItem[]; filter: 'all' | 'unread' }) {
  const { m, f, locale } = useI18n();
  const t = m.views;
  const router = useRouter();
  const { flash, run } = useSubmit();
  const [type, setType] = useState('');
  const [highOnly, setHighOnly] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // Kept apart from the list so the details stay up when reading one removes it from "Unread".
  const [detail, setDetail] = useState<NotificationItem | null>(null);
  const markRead = (id: string) => run(() => api(`/notifications/${id}/read`, { method: 'POST' }));
  const typeName = (k: string) => (m.settings as Record<string, string>)[`type_${k}`] ?? k;

  const types = [...new Set(items.map((i) => i.type))];
  const high = items.filter(isHighPriority).length;
  const shown = items.filter((i) => (!type || i.type === type) && (!highOnly || isHighPriority(i)));

  const today = campusDate();
  const yesterday = campusDate(new Date(Date.now() - 86_400_000));
  const groups = (['today', 'yesterday', 'earlier'] as const)
    .map((k) => ({
      k,
      list: shown.filter((i) => {
        const d = campusDate(new Date(i.createdAt));
        return k === 'today' ? d === today : k === 'yesterday' ? d === yesterday : d !== today && d !== yesterday;
      }),
    }))
    .filter((g) => g.list.length);

  const show = (it: NotificationItem) => {
    setDetail(it);
    setOpenId(it.id);
    if (!it.readAt) void markRead(it.id).then((ok) => { if (ok) router.refresh(); });
  };

  return (
    <>
      {items.length > 0 && (types.length > 1 || high > 0) ? (
        <div className={n.tools}>
          {types.length > 1 ? (
            <Select aria-label={t.type} value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">{t.allTypes}</option>
              {types.map((k) => (
                <option key={k} value={k}>
                  {typeName(k)}
                </option>
              ))}
            </Select>
          ) : null}
          {high > 0 ? (
            <button type="button" className={n.toggle} aria-pressed={highOnly} onClick={() => setHighOnly((v) => !v)}>
              <AlertTriangle size={15} aria-hidden />
              {fill(t.highOnly, { n: high })}
            </button>
          ) : null}
        </div>
      ) : null}
      {flash?.tone === 'bad' ? <Notice tone="bad" live>{flash.text}</Notice> : null}
      {items.length === 0 ? (
        <Empty icon={<Bell size={24} aria-hidden />} title={filter === 'unread' ? m.inbox.emptyUnread : m.inbox.empty} />
      ) : shown.length === 0 ? (
        <Empty icon={<Bell size={24} aria-hidden />} title={t.noneOfType} />
      ) : (
        groups.map((g) => (
          <section key={g.k} aria-label={t[g.k]}>
            <h2 className={n.groupHead}>{t[g.k]}</h2>
            <ul className={n.inbox}>
              {g.list.map((it) => {
                const unread = !it.readAt;
                const Icon = ICON[it.type] ?? Bell;
                const urgent = isHighPriority(it);
                return (
                  <li key={it.id} className={unread ? n.unread : undefined}>
                    <span className={n.icon} data-high={urgent} aria-hidden>
                      <Icon size={17} />
                    </span>
                    <div className={n.content}>
                      <p className={n.title}>
                        <button type="button" onClick={() => show(it)}>
                          {unread ? <span className="visually-hidden">{m.inbox.unread}: </span> : null}
                          {renderNotification(locale, it.titleKey, it.params)}
                        </button>
                        {urgent ? <Tag tone="bad" icon={<AlertTriangle size={13} aria-hidden />}>{t.high}</Tag> : null}
                      </p>
                      <p className={n.body}>{renderNotification(locale, it.bodyKey, it.params)}</p>
                      <p className={n.meta}>
                        {typeName(it.type)} · <time dateTime={it.createdAt}>{f.dateTime(it.createdAt)}</time>
                      </p>
                    </div>
                    {unread ? (
                      <Button size="small" variant="ghost" onClick={async () => { if (await markRead(it.id)) router.refresh(); }}>
                        {m.inbox.markRead}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
      {detail ? (
        <Drawer open={openId === detail.id} onOpenChange={(o) => !o && setOpenId(null)} title={renderNotification(locale, detail.titleKey, detail.params)} sub={typeName(detail.type)}>
          <p className={n.detailBody}>{renderNotification(locale, detail.bodyKey, detail.params)}</p>
          <dl className={n.facts}>
            <dt>{t.received}</dt>
            <dd>{f.dateTime(detail.createdAt)}</dd>
            <dt>{t.priority}</dt>
            <dd>{isHighPriority(detail) ? t.high : t.normal}</dd>
            {detail.readAt ? (
              <>
                <dt>{t.state}</dt>
                <dd>{fill(t.readAt, { when: f.dateTime(detail.readAt) })}</dd>
              </>
            ) : null}
          </dl>
          {detail.link ? (
            <Link href={detail.link} className={`${ui.btn} ${ui.primary}`} style={{ justifySelf: 'start' }}>
              {t.openRelated}
              <ArrowRight size={16} aria-hidden className={n.arrow} />
            </Link>
          ) : null}
        </Drawer>
      ) : null}
    </>
  );
}
