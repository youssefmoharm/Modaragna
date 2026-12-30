import { NextResponse, type NextRequest } from 'next/server';
import { serviceUrl } from '@modaragna/contracts';

const PUBLIC = ['/login', '/reset-password'];

/**
 * What a page may load. Scripts run only from this site or with the page's one-time code (Next.js adds it to its
 * own inline scripts), so text that someone typed can never run as a script. Styles are looser, because React
 * writes style attributes.
 */
function contentPolicy(nonce: string) {
  const dev = process.env.NODE_ENV === 'development';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export async function proxy(req: NextRequest) {
  const policy = contentPolicy(crypto.randomUUID().replaceAll('-', ''));
  // Next.js reads the code from the request header while it renders the page.
  const headers = new Headers(req.headers);
  headers.set('content-security-policy', policy);
  const res = await route(req, headers);
  res.headers.set('content-security-policy', policy);
  return res;
}

/**
 * Runs before every page. A missing access cookie with a valid refresh cookie is
 * renewed here (navigating counts as activity); otherwise the person signs in.
 */
async function route(req: NextRequest, headers: Headers): Promise<NextResponse> {
  const { pathname, search } = req.nextUrl;
  const isPublic = PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const access = req.cookies.get('mod_at')?.value;
  const refresh = req.cookies.get('mod_rt')?.value;

  if (access) {
    if (pathname === '/login') return NextResponse.redirect(new URL('/', req.url));
    return NextResponse.next({ request: { headers } });
  }

  if (refresh) {
    const res = await fetch(`${serviceUrl('user')}/auth/refresh`, {
      method: 'POST',
      headers: { cookie: `mod_rt=${refresh}`, 'user-agent': req.headers.get('user-agent') ?? '' },
    }).catch(() => null);
    if (res?.ok) {
      const { accessToken } = (await res.json()) as { accessToken: string };
      headers.set('cookie', `${req.headers.get('cookie') ?? ''}; mod_at=${accessToken}`);
      const next = pathname === '/login' ? NextResponse.redirect(new URL('/', req.url)) : NextResponse.next({ request: { headers } });
      for (const c of res.headers.getSetCookie()) next.headers.append('set-cookie', c);
      return next;
    }
    if (isPublic) {
      const out = NextResponse.next({ request: { headers } });
      out.cookies.delete('mod_rt');
      return out;
    }
    const out = NextResponse.redirect(new URL(`/login?expired=1&next=${encodeURIComponent(pathname + search)}`, req.url));
    out.cookies.delete('mod_rt');
    return out;
  }

  if (isPublic) return NextResponse.next({ request: { headers } });
  const target = pathname === '/' ? '/login' : `/login?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(new URL(target, req.url));
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|logo.png|mark.png|robots.txt|sw.js|manifest.webmanifest|icons/).*)'],
};
