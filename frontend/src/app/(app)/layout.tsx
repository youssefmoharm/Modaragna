import { Shell } from '@/components/shell/shell';
import { getMe, getPlatform } from '@/lib/session';
import { cookies } from 'next/headers';
import { tryServerFetch } from '@/lib/api-server';
import { NAV_COOKIE } from '@/lib/nav-state';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  const [count, platform] = await Promise.all([
    tryServerFetch<{ unread: number }>('notification', '/unread-count'),
    getPlatform(),
  ]);
  const rail = (await cookies()).get(NAV_COOKIE)?.value === 'rail';
  return (
    <Shell user={{ fullName: me.fullName, fullNameAr: me.fullNameAr, role: me.role, email: me.email }} unread={count?.unread ?? 0} simulated={platform.simulated} rail={rail}>
      {children}
    </Shell>
  );
}
