import { getI18n } from '@/i18n/server';
import { HallRows } from '@/components/plan/hall';
import { cx } from '@/components/ui';
import st from '@/components/ui/stage.module.css';
import s from './loading.module.css';

/** Shown while a screen's data loads: the hall with its rows lighting up in turn, announced once to screen readers. */
export default async function Loading() {
  const { m } = await getI18n();
  return (
    <>
      <div className={cx('stage on-navy', st.stage)} aria-busy="true">
        <HallRows className={cx(st.rows, s.rows)} />
        <span className="visually-hidden">{m.loading.page}</span>
        <div aria-hidden className={cx('gutter', s.header)}>
          <span style={{ width: '16rem', height: '1.875rem' }} />
          <span style={{ width: '24rem', height: '0.875rem' }} />
        </div>
      </div>
      <div aria-hidden className={s.wrap}>
        <div className={s.stats} />
        <div className={s.panel}>
          <span className="skeleton" style={{ width: '24%', height: '1rem' }} />
          {[92, 84, 88, 70, 80].map((w, i) => (
            <span key={i} className="skeleton" style={{ width: `${w}%`, height: '0.875rem' }} />
          ))}
        </div>
      </div>
    </>
  );
}
