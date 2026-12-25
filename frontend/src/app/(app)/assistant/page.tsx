import type { Metadata } from 'next';
import { getI18n } from '@/i18n/server';
import { requireRole } from '@/lib/session';
import { PageHeader } from '@/components/ui';
import { OpsAssistant } from '@/components/ask/ops-assistant';

export const metadata: Metadata = { title: 'Operations assistant' };

export default async function AssistantPage() {
  await requireRole('administrator', 'it_administrator');
  const { m } = await getI18n();
  return (
    <>
      <PageHeader title={m.assist.title} lead={m.assist.lead} />
      <OpsAssistant />
    </>
  );
}
