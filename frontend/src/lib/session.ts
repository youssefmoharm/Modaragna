import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import type { Platform, Role } from '@modaragna/contracts';
import { serverFetch, tryServerFetch } from './api-server';

export type Me = { id: string; email: string; fullName: string; fullNameAr: string | null; role: Role; locale: 'en' | 'ar' };

/** The signed-in person, read once per request from the user service. */
export const getMe = cache(async (): Promise<Me> => {
  const { user } = await serverFetch<{ user: Me }>('user', '/me');
  return user;
});

/** Whether this installation is a demo or live, and what is connected. Unknown is treated as live with nothing connected. */
export const getPlatform = cache(async (): Promise<Platform> => (await tryServerFetch<Platform>('user', '/platform')) ?? { simulated: false, transcription: false });

export async function requireRole(...roles: Role[]): Promise<Me> {
  const me = await getMe();
  if (!roles.includes(me.role)) redirect('/');
  return me;
}

/** The page each role lands on after signing in. */
export const HOME_BY_ROLE: Record<Role, string> = {
  student: '/today',
  instructor: '/overview',
  teaching_assistant: '/overview',
  administrator: '/dashboard',
  facility_manager: '/overview',
  it_administrator: '/dashboard',
};
