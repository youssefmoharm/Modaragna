import { createMailer, emailLayout, escapeHtml, type ServiceContext } from '@modaragna/service-kit';
import { newOpaqueToken, sha256 } from './tokens.js';
import type { UserConfig } from './config.js';

type Kind = 'reset' | 'welcome';
const HOURS: Record<Kind, number> = { reset: 0.5, welcome: 72 };

let mailer: ReturnType<typeof createMailer> | null = null;

/** Puts a one-time link in the database and returns its address. Only the hash of the token is stored. */
async function createLink(ctx: ServiceContext<UserConfig>, userId: string, kind: Kind): Promise<string> {
  const token = newOpaqueToken();
  await ctx.sql`insert into password_resets (token_hash, user_id, expires_at)
    values (${sha256(token)}, ${userId}, now() + ${`${HOURS[kind] * 60} minutes`}::interval)`;
  return `${ctx.config.PUBLIC_APP_URL}/reset-password?token=${token}`;
}

/** How many welcome emails go out per minute, so a large import does not trip the mail server's limits. */
export const WELCOME_BATCH = 50;

/**
 * Sends the welcome emails still owed to imported accounts. One stays pending until the mail server
 * accepts it; when the server refuses, the rest wait for the next run instead of failing one by one.
 */
export async function sendWelcomeEmails(ctx: ServiceContext<UserConfig>): Promise<void> {
  const due = await ctx.sql`select id, email::text as email, locale from users where welcome_pending and active order by created_at, id limit ${WELCOME_BATCH}`;
  for (const u of due) {
    const id = String(u.id);
    const url = await createLink(ctx, id, 'welcome');
    try {
      await deliver({ email: String(u.email), locale: u.locale as string }, 'welcome', url);
    } catch (err) {
      await ctx.sql`delete from password_resets where token_hash = ${sha256(url.split('token=')[1]!)}`;
      throw err;
    }
    await ctx.sql`update users set welcome_pending = false where id = ${id}`;
  }
}

/**
 * Emails a one-time link to /reset-password. "reset" is the forgotten-password flow (30 minutes);
 * "welcome" is sent to a new account so IT never sees or sets a password (72 hours).
 */
export async function sendPasswordLink(
  ctx: ServiceContext<UserConfig>,
  user: { id: string; email: string; locale?: string | null },
  kind: Kind,
): Promise<void> {
  const url = await createLink(ctx, user.id, kind);
  // The person asking is not told whether the email went out, so a failure is only logged.
  deliver(user, kind, url).catch((err) => ctx.app.log.error({ err }, `${kind} email failed`));
}

async function deliver(user: { email: string; locale?: string | null }, kind: Kind, url: string): Promise<void> {
  mailer ??= createMailer();
  const ar = user.locale === 'ar';
  const copy = {
    reset: {
      subject: ar ? 'إعادة تعيين كلمة المرور في مدرجنا' : 'Reset your Modaragna password',
      text: ar
        ? `لإعادة تعيين كلمة المرور افتح هذا الرابط خلال 30 دقيقة: ${url}`
        : `Open this link within 30 minutes to choose a new password: ${url}\n\nIf you did not ask for this, ignore this email.`,
      body: ar ? 'استخدم الزر أدناه خلال 30 دقيقة لاختيار كلمة مرور جديدة.' : 'Use the button below within 30 minutes to choose a new password. If you did not ask for this, you can ignore this email.',
      button: ar ? 'اختيار كلمة مرور جديدة' : 'Choose a new password',
    },
    welcome: {
      subject: ar ? 'تم إنشاء حسابك في مدرجنا' : 'Your Modaragna account is ready',
      text: ar
        ? `أُنشئ لك حساب في مدرجنا. اختر كلمة المرور من هذا الرابط خلال 3 أيام: ${url}`
        : `An account was created for you on Modaragna. Choose your password within 3 days: ${url}`,
      body: ar ? 'أُنشئ لك حساب في مدرجنا. استخدم الزر أدناه خلال 3 أيام لاختيار كلمة المرور.' : 'An account was created for you on Modaragna. Use the button below within 3 days to choose your password.',
      button: ar ? 'اختيار كلمة المرور' : 'Choose your password',
    },
  }[kind];
  const html = emailLayout(copy.subject, `<p>${escapeHtml(copy.body)}</p>`, { label: copy.button, url });
  await mailer.send(user.email, copy.subject, copy.text, html);
}
