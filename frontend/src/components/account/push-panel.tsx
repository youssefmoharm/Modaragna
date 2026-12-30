'use client';

import { useEffect, useState } from 'react';
import { Laptop, Smartphone } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { pushSupport, thisDevice, turnOffPush, turnOnPush, type PushDevice, type PushInfo, type PushSupport } from '@/lib/push';
import { Button, cx, Notice, ui } from '@/components/ui';
import { useSubmit } from '@/components/ui/use-submit';
import n from './account.module.css';

/** Push notifications for the browser in use, and the list of all my devices that receive them. */
export function PushPanel({ initial }: { initial: PushInfo }) {
  const { m, locale, f } = useI18n();
  const t = m.push;
  const [devices, setDevices] = useState(initial.devices);
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);
  const { busy, flash, run } = useSubmit();

  useEffect(() => {
    let stopped = false;
    void thisDevice()
      .catch(() => null)
      .then((d) => {
        if (stopped) return;
        setHere(d?.id ?? null);
        setSupport(pushSupport());
      });
    return () => { stopped = true; };
  }, []);

  if (!initial.enabled || !initial.publicKey) return <p>{t.off}</p>;

  const drop = (id: string) => {
    setDevices((ds) => ds.filter((d) => d.id !== id));
    if (id === here) setHere(null);
  };
  const turnOn = () => {
    setNote(null);
    void run(async () => {
      const d = await turnOnPush(initial.publicKey!);
      if (d === 'blocked') setSupport('blocked');
      else if (d === 'dismissed' || d === 'refused') setNote({ tone: 'warn', text: t[d] });
      else {
        setDevices((ds) => [...ds.filter((x) => x.id !== d.id), d]);
        setHere(d.id);
        setNote({ tone: 'ok', text: t.turnedOn });
      }
    });
  };
  const remove = (d: PushDevice) => {
    setNote(null);
    void run(async () => {
      if (d.id === here) await turnOffPush();
      else await api(`/notifications/push/devices/${d.id}`, { method: 'DELETE' });
      drop(d.id);
      setNote({ tone: 'ok', text: d.id === here ? t.turnedOff : t.removed });
    });
  };
  const test = (d: PushDevice) => {
    setNote(null);
    void run(async () => {
      const { result } = await api<{ result: 'sent' | 'gone' | 'failed' }>(`/notifications/push/devices/${d.id}/test`, { method: 'POST', body: { locale } });
      if (result === 'gone') drop(d.id);
      setNote({ tone: result === 'sent' ? 'ok' : 'warn', text: t[`test_${result}`] });
    });
  };
  const nameOf = (d: PushDevice) => (d.browser && d.system ? fill(t.deviceName, { browser: d.browser, system: d.system }) : (d.browser ?? d.system ?? t.unknownDevice));

  return (
    <div className={ui.formGrid}>
      {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : note ? <Notice tone={note.tone} live>{note.text}</Notice> : null}
      {support === 'ready' && !here ? (
        <div>
          <Button variant="primary" busy={busy} onClick={turnOn}>{t.turnOn}</Button>
          <p className={cx(ui.hint, n.ownDevice)}>{t.ownDevice}</p>
        </div>
      ) : null}
      {support === 'blocked' || support === 'insecure' || support === 'unsupported' ? <Notice tone="warn">{t[support]}</Notice> : null}
      {support === 'install' ? (
        <div>
          <p>{t.install}</p>
          <ol>
            <li>{t.install1}</li>
            <li>{t.install2}</li>
            <li>{t.install3}</li>
          </ol>
        </div>
      ) : null}
      {devices.length ? (
        <ul className={n.devices} aria-label={t.devices}>
          {devices.map((d) => {
            const Icon = /iPhone|iPad|Android/.test(d.system ?? '') ? Smartphone : Laptop;
            return (
              <li key={d.id}>
                <Icon size={20} aria-hidden />
                <div>
                  <strong>{nameOf(d)}</strong>
                  <span>{d.id === here ? t.thisDevice : d.lastSentAt ? fill(t.lastSent, { when: f.relative(d.lastSentAt) }) : fill(t.since, { date: f.date(d.createdAt) })}</span>
                </div>
                <div className={n.deviceActions}>
                  <Button size="small" variant="secondary" disabled={busy} onClick={() => test(d)} aria-label={`${t.test}: ${nameOf(d)}`}>{t.test}</Button>
                  <Button size="small" variant="ghost" disabled={busy} onClick={() => remove(d)} aria-label={`${d.id === here ? t.turnOff : t.remove}: ${nameOf(d)}`}>{d.id === here ? t.turnOff : t.remove}</Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
