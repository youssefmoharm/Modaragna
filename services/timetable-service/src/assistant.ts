/**
 * The operations assistant (smart campus phase 6).
 *
 * It is not a language model. A question in English or Arabic is matched to one of a fixed set of
 * questions by keywords, and each question is answered by calling the platform's own routes with the
 * asker's own sign-in, so it can only ever see what the asker may see. Every answer carries the rows
 * it was built from, the route it read and the rule it applied; when the route refuses or returns
 * nothing, the assistant says so instead of answering.
 */
import { z } from 'zod';
import { type ServiceContext } from '@modaragna/service-kit';
import { addDays } from './forecast.js';
import { campusToday } from './requests.js';

export const INTENTS = ['available_labs', 'busiest_building', 'urgent_requests', 'lab_violations', 'alternative_room', 'overcrowded_next_week'] as const;
export type Intent = (typeof INTENTS)[number];

/** Arabic letters folded to one form, and both languages lower-cased with punctuation dropped. */
export function normalise(text: string) {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '') // harakat and tatweel
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Keyword stems per question; a stem matches when a word of the question starts with it. Weights favour the specific words. */
const KEYWORDS: Record<Intent, [string, number][]> = {
  available_labs: [['lab', 1], ['laborator', 1], ['معمل', 1], ['معامل', 1], ['مختبر', 1], ['available', 2], ['free', 2], ['open', 1], ['متاح', 2], ['متوفر', 2], ['فاضي', 2], ['فارغ', 2]],
  busiest_building: [['building', 1], ['مبني', 1], ['مباني', 1], ['utili', 2], ['busiest', 3], ['highest', 2], ['most used', 3], ['استخدام', 2], ['اشغال', 2], ['اعلي', 2], ['اكثر', 1]],
  urgent_requests: [['request', 1], ['طلب', 1], ['طلبات', 1], ['urgent', 3], ['pending', 2], ['عاجل', 3], ['معلق', 2], ['انتظار', 2]],
  lab_violations: [['lab', 1], ['معمل', 1], ['معامل', 1], ['مختبر', 1], ['violation', 3], ['denied', 3], ['refus', 3], ['unauthori', 3], ['incident', 2], ['مخالف', 3], ['رفض', 3], ['مرفوض', 3], ['غير مصرح', 3], ['حوادث', 2]],
  alternative_room: [['alternative', 3], ['another room', 3], ['other room', 3], ['suggest', 2], ['instructor', 1], ['dr', 1], ['بديل', 3], ['بديله', 3], ['قاعه اخري', 3], ['اقترح', 2], ['دكتور', 1], ['محاضر', 1]],
  overcrowded_next_week: [['overcrowd', 3], ['over capacity', 3], ['too small', 3], ['crowd', 2], ['next week', 2], ['ازدحام', 3], ['مزدحم', 3], ['تتجاوز', 3], ['السعه', 2], ['الاسبوع القادم', 2], ['الاسبوع الجاي', 2]],
};

export function match(question: string): { intent: Intent | null; matched: string[]; candidates: Intent[] } {
  const q = normalise(question);
  const words = q.split(' ');
  const hit = (stem: string) => (stem.includes(' ') ? q.includes(stem) : words.some((w) => w.startsWith(stem) || (w.startsWith('ال') && w.slice(2).startsWith(stem))));
  const scored = INTENTS.map((intent) => {
    const matched = KEYWORDS[intent].filter(([s]) => hit(s));
    return { intent, matched: matched.map(([s]) => s), score: matched.reduce((a, [, w]) => a + w, 0) };
  }).sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  // A question needs a clear winner with at least one specific word; otherwise the assistant asks to rephrase.
  if (!best || best.score < 3 || best.score === next?.score) return { intent: null, matched: [], candidates: scored.filter((s) => s.score > 0).map((s) => s.intent).slice(0, 3) };
  return { intent: best.intent, matched: best.matched, candidates: [] };
}

type Answer = {
  intent: Intent | null;
  status: 'answered' | 'no_data' | 'forbidden' | 'not_understood' | 'needs_detail';
  /** What the answer says, as a phrase key and its figures; the screen puts it into words in the reader's language. */
  summary: { key: string; params: Record<string, string | number> };
  rows: Record<string, unknown>[];
  /** Where the figures came from and the rule applied, so every answer can be checked. */
  source: { route: string; rule: string } | null;
  matched: string[];
  suggestions: Intent[];
};

export function assistantRoutes(ctx: ServiceContext) {
  const { app } = ctx;

  app.post('/assistant/ask', { preHandler: ctx.requirePermission('assistant.ask') }, async (req) => {
    const me = ctx.user(req);
    const body = ctx.parse(z.object({ question: z.string().trim().min(3).max(300) }), req.body);
    const cookie = req.headers.cookie ?? '';
    // The assistant reads through the same routes as the screens, with the asker's own sign-in.
    const read = async <T>(url: string) => {
      const res = await app.inject({ method: 'GET', url, headers: { cookie } });
      if (res.statusCode === 401 || res.statusCode === 403) return { forbidden: true as const };
      if (res.statusCode !== 200) throw new Error(`assistant could not read ${url}: ${res.statusCode}`);
      return { forbidden: false as const, data: res.json() as T };
    };
    const { intent, matched, candidates } = match(body.question);
    const base = { intent, matched, suggestions: [] as Intent[], rows: [] as Record<string, unknown>[] };
    const refused = (route: string): Answer => ({ ...base, status: 'forbidden', summary: { key: 'forbidden', params: {} }, source: { route, rule: 'permission' } });
    const empty = (route: string, rule: string): Answer => ({ ...base, status: 'no_data', summary: { key: `${intent}.none`, params: {} }, source: { route, rule } });

    let answer: Answer;
    if (!intent) {
      answer = { ...base, status: 'not_understood', summary: { key: 'not_understood', params: {} }, source: null, suggestions: candidates.length ? candidates : [...INTENTS] };
    } else if (intent === 'available_labs' || intent === 'lab_violations' || intent === 'busiest_building') {
      const route = '/dashboard';
      type Dash = {
        filters: { from: string; to: string };
        labs: { roomId: string; name: string; nameAr: string | null; building: string; state: string; capacity: number; deniedInPeriod: number; openIncidents: number }[];
        buildings: { code: string; name: string; nameAr: string | null; timePercent: number | null; seatFillPercent: number | null }[];
      };
      const r = await read<Dash>(route);
      if (r.forbidden) answer = refused(route);
      else if (intent === 'available_labs') {
        const rows = r.data.labs.filter((l) => l.state === 'available').map((l) => ({ room: `${l.building} ${l.name}`, roomAr: l.nameAr ? `${l.building} ${l.nameAr}` : null, capacity: l.capacity }));
        const rule = 'lab_free_now';
        answer = rows.length
          ? { ...base, status: 'answered', rows, summary: { key: 'available_labs.some', params: { count: rows.length, total: r.data.labs.length } }, source: { route, rule } }
          : empty(route, rule);
      } else if (intent === 'lab_violations') {
        const rows = r.data.labs
          .filter((l) => l.deniedInPeriod > 0)
          .sort((a, b) => b.deniedInPeriod - a.deniedInPeriod)
          .map((l) => ({ room: `${l.building} ${l.name}`, roomAr: l.nameAr ? `${l.building} ${l.nameAr}` : null, denied: l.deniedInPeriod, openIncidents: l.openIncidents }));
        const rule = 'denied_in_period';
        answer = rows.length
          ? { ...base, status: 'answered', rows, summary: { key: 'lab_violations.some', params: { room: rows[0]!.room, count: rows[0]!.denied, from: r.data.filters.from, to: r.data.filters.to } }, source: { route, rule } }
          : empty(route, rule);
      } else {
        const rows = r.data.buildings
          .filter((b) => b.timePercent !== null)
          .sort((a, b) => b.timePercent! - a.timePercent!)
          .map((b) => ({ building: `${b.code} ${b.name}`, buildingAr: b.nameAr ? `${b.code} ${b.nameAr}` : null, timePercent: b.timePercent, seatFillPercent: b.seatFillPercent }));
        const rule = 'time_booked_share';
        answer = rows.length
          ? { ...base, status: 'answered', rows, summary: { key: 'busiest_building.some', params: { building: rows[0]!.building, percent: rows[0]!.timePercent!, from: r.data.filters.from, to: r.data.filters.to } }, source: { route, rule } }
          : empty(route, rule);
      }
    } else if (intent === 'urgent_requests' || intent === 'alternative_room') {
      const route = '/requests?status=open';
      type Req = { id: string; seq: number; priority: number; status: string; date: string | null; weekday: string; startTime: string; endTime: string; expectedSize: number;
        course: { code: string } | null; requester: { fullName: string; fullNameAr: string | null } };
      const r = await read<{ items: Req[] }>(route);
      if (r.forbidden) answer = refused(route);
      else if (intent === 'urgent_requests') {
        const rows = r.data.items.filter((x) => x.priority >= 60 && x.status === 'pending').map((x) => ({
          id: x.id, seq: x.seq, priority: x.priority, course: x.course?.code ?? '', person: x.requester.fullName, personAr: x.requester.fullNameAr,
          when: `${x.date ?? x.weekday} ${x.startTime}–${x.endTime}`,
        }));
        const rule = 'priority_at_least_60';
        answer = rows.length
          ? { ...base, status: 'answered', rows, summary: { key: 'urgent_requests.some', params: { count: rows.length, open: r.data.items.length } }, source: { route, rule } }
          : empty(route, rule);
      } else {
        // The instructor must be named in the question, by any part of their name in either language.
        // Arabic joins "for" (ل), "with" (ب) and "and" (و) to the next word, so those are tried without the letter too.
        const qWords = new Set(normalise(body.question).split(' ').flatMap((w) => (/^[لبو]/.test(w) && w.length > 3 ? [w, w.slice(1)] : [w])));
        const named = r.data.items.filter((x) =>
          [x.requester.fullName, x.requester.fullNameAr ?? ''].some((n) => normalise(n).split(' ').some((part) => part.length >= 3 && qWords.has(part))),
        );
        if (!named.length) {
          answer = { ...base, status: 'needs_detail', summary: { key: 'alternative_room.who', params: { open: r.data.items.length } }, source: { route, rule: 'named_requester' },
            rows: [...new Map(r.data.items.map((x) => [x.requester.fullName, { person: x.requester.fullName, personAr: x.requester.fullNameAr }])).values()] };
        } else {
          const first = named[0]!;
          const detail = await read<{ recommendations: { items: { name: string; nameAr: string | null; building: string; capacity: number; score: number }[] } | null }>(`/requests/${first.id}`);
          const rule = 'recommendation_rules';
          if (detail.forbidden) answer = refused(`/requests/${first.id}`);
          else {
            const rows = (detail.data.recommendations?.items ?? []).slice(0, 5).map((x) => ({ room: `${x.building} ${x.name}`, roomAr: x.nameAr ? `${x.building} ${x.nameAr}` : null, capacity: x.capacity, score: x.score }));
            answer = rows.length
              ? { ...base, status: 'answered', rows, summary: { key: 'alternative_room.some', params: { person: first.requester.fullName, course: first.course?.code ?? '', seq: first.seq, people: first.expectedSize } }, source: { route: `/requests/${first.id}`, rule } }
              : empty(`/requests/${first.id}`, rule);
          }
        }
      }
    } else {
      const from = campusToday();
      const to = addDays(from, 6);
      const route = `/insights/forecast?from=${from}&to=${to}`;
      type F = { items: { date: string; startMin: number; expected: number; verdict: string; room: { name: string; nameAr: string | null; building: string; capacity: number } | null; course: { code: string } | null; alternatives: { name: string; building: string }[] }[] };
      const r = await read<F>(route);
      if (r.forbidden) answer = refused(route);
      else {
        const rows = r.data.items.filter((x) => x.verdict === 'over' && x.room).map((x) => ({
          date: x.date, time: `${String(Math.floor(x.startMin / 60)).padStart(2, '0')}:${String(x.startMin % 60).padStart(2, '0')}`,
          room: `${x.room!.building} ${x.room!.name}`, roomAr: x.room!.nameAr ? `${x.room!.building} ${x.room!.nameAr}` : null,
          course: x.course?.code ?? '', expected: x.expected, capacity: x.room!.capacity,
          suggestion: x.alternatives[0] ? `${x.alternatives[0].building} ${x.alternatives[0].name}` : null,
        }));
        const rule = 'expected_above_capacity';
        answer = rows.length
          ? { ...base, status: 'answered', rows, summary: { key: 'overcrowded_next_week.some', params: { count: rows.length, from, to } }, source: { route, rule } }
          : empty(route, rule);
      }
    }

    await ctx
      .call('user', '/internal/audit', { body: { userId: me.userId, action: 'assistant_asked', result: answer.status === 'forbidden' ? 'denied' : 'success', detail: { intent, status: answer.status }, ip: req.ip } })
      .catch(() => {});
    return answer;
  });
}
