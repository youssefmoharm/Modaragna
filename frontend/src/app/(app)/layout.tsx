import { Shell } from '@/components/shell/shell';
import { getMe, getPlatform } from '@/lib/session';
import { tryServerFetch } from '@/lib/api-server';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  const [count, platform] = await Promise.all([
    tryServerFetch<{ unread: number }>('notification', '/unread-count'),
    getPlatform(),
  ]);
  return (
    <Shell user={{ fullName: me.fullName, fullNameAr: me.fullNameAr, role: me.role, email: me.email }} unread={count?.unread ?? 0} simulated={platform.simulated}>
      {children}
    </Shell>
  );
}
