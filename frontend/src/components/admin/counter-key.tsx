'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Field, Input, Notice, Textarea, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';

const PATH = '/api/occupancy/counters/report';

/** The address counters send to, as this browser reaches the site. */
export function CounterAddress() {
  const [origin, setOrigin] = useState('');
  useEffect(() => setOrigin(window.location.origin), []);
  return <code dir="ltr" style={{ overflowWrap: 'anywhere' }}>POST {origin}{PATH}</code>;
}

/** Creates the private key of one people counter and shows it a single time. */
export function CounterKey({ camera }: { camera: { id: string; label: string; hasKey: boolean } }) {
  const { m } = useI18n();
  const t = m.live;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [copied, setCopied] = useState(false);
  const { busy, flash, setFlash, run } = useSubmit();
  const example = key ? `curl -X POST ${window.location.origin}${PATH} -H "Authorization: Bearer ${key}" -H "Content-Type: application/json" -d '{"people": 12}'` : '';
  const label = camera.hasKey ? t.counterKeyNew : t.counterKey;
  return (
    <>
      <Button size="small" onClick={() => { setKey(''); setCopied(false); setFlash(null); setOpen(true); }}>
        <KeyRound size={14} aria-hidden />
        {label}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={fill(t.counterKeyTitle, { name: camera.label })} description={key ? t.counterKeyOnce : camera.hasKey ? t.counterKeyReplace : t.countersLead}>
        <div className={ui.formGrid}>
          {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
          {key ? (
            <>
              <Field label={fill(t.counterKeyTitle, { name: camera.label })} htmlFor="ck-key">
                <Input id="ck-key" readOnly dir="ltr" value={key} onFocus={(e) => e.target.select()} />
              </Field>
              <Field label={t.counterKeyExample} htmlFor="ck-ex">
                <Textarea id="ck-ex" readOnly dir="ltr" rows={5} value={example} onFocus={(e) => e.target.select()} />
              </Field>
            </>
          ) : null}
          <DialogActions>
            <Button onClick={() => setOpen(false)}>{key ? m.common.done : m.common.cancel}</Button>
            {key ? (
              <Button variant="primary" onClick={() => void navigator.clipboard?.writeText(key).then(() => setCopied(true), () => undefined)}>{copied ? t.copied : t.copy}</Button>
            ) : (
              <Button
                variant="primary"
                busy={busy}
                onClick={async () => {
                  const r = await run(() => api<{ key: string }>(`/campus/cameras/${camera.id}/key`, { method: 'POST' }));
                  if (r) {
                    setKey(r.key);
                    router.refresh();
                  }
                }}
              >
                {label}
              </Button>
            )}
          </DialogActions>
        </div>
      </Dialog>
    </>
  );
}
