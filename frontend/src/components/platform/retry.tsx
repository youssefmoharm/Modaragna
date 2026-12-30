'use client';

import { useRouter } from 'next/navigation';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Notice } from '@/components/ui';
import { useSubmit } from '@/components/ui/use-submit';

/** Sends the events of one service again after the cause has been fixed. */
export function RetryEvents({ service }: { service: string }) {
  const { m } = useI18n();
  const router = useRouter();
  const { busy, flash, setFlash, run } = useSubmit();
  return (
    <>
      <Button
        size="small"
        busy={busy}
        onClick={async () => {
          const r = await run(() => api<{ retried: number }>(`/notifications/integrations/${service}/retry`, { method: 'POST' }));
          if (!r) return;
          setFlash({ tone: 'ok', text: fill(m.integrations.retried, { n: r.retried }) });
          router.refresh();
        }}
      >
        {m.integrations.retry}
      </Button>
      {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
    </>
  );
}
