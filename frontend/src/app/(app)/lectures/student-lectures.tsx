import Link from 'next/link';
import { ArrowRight, BookOpen, MessageSquareText } from 'lucide-react';
import { getI18n } from '@/i18n/server';
import { serverFetch } from '@/lib/api-server';
import { courseColor } from '@/lib/course-color';
import { fill, clip } from '@/lib/format';
import { pick } from '@/lib/pick';
import type { Course, PublishedMinutesItem } from '@/lib/types';
import { ButtonLink, Empty, PageHeader, Panel, ui } from '@/components/ui';
import s from '../pages.module.css';

export async function StudentLectures({ course }: { course?: string }) {
  const { m, f, locale } = await getI18n();
  const [courses, minutes] = await Promise.all([
    serverFetch<{ items: Course[] }>('user', '/courses'),
    serverFetch<{ items: PublishedMinutesItem[] }>('minutes', '/published'),
  ]);
  const byId = new Map(courses.items.map((c) => [c.id, c]));
  const items = minutes.items.filter((x) => !course || x.courseId === course);
  return (
    <>
      <PageHeader
        title={m.lectures.title}
        lead={m.lectures.leadStudent}
        actions={
          <ButtonLink href="/ask" variant="secondary">
            <MessageSquareText size={16} aria-hidden />
            {m.lectures.askAbout}
          </ButtonLink>
        }
      />
      <nav className={ui.segmented} aria-label={m.lectures.filterCourse} style={{ marginBlockEnd: '1.25rem', flexWrap: 'wrap' }}>
        <Link href="/lectures" aria-current={!course ? 'page' : undefined}>
          {m.lectures.allCourses}
        </Link>
        {courses.items.map((c) => (
          <Link key={c.id} href={`/lectures?course=${c.id}`} aria-current={course === c.id ? 'page' : undefined}>
            {c.code}
          </Link>
        ))}
      </nav>
      {items.length === 0 ? (
        <Panel flush>
          <Empty icon={<BookOpen size={28} aria-hidden />} title={m.lectures.empty} />
        </Panel>
      ) : (
        <ul className={s.lectures}>
          {items.map((x) => {
            const c = byId.get(x.courseId);
            return (
              <li key={x.id}>
                <Link href={`/lectures/minutes/${x.id}`} className={s.lecture} style={courseColor(c?.code)}>
                  <div className={s.lectureSide}>
                    <span className={s.courseCode}>{c?.code}</span>
                    <span className={s.muted}>{f.date(x.lectureDate)}</span>
                  </div>
                  <div>
                    <h2>{x.lectureTitle}</h2>
                    <span className={s.itemMeta}>
                      {c ? `${pick(locale, c.title, c.titleAr)} · ` : ''}
                      {fill(m.lectures.quizCount, { n: x.quizCount })}
                    </span>
                    <p>{clip(x.excerpt, 220)}</p>
                  </div>
                  <ArrowRight size={22} aria-hidden className="flip-rtl" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
