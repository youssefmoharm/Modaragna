'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Download, FileUp } from 'lucide-react';
import { IMPORT_COLUMNS, type ImportKind, type ImportResult } from '@modaragna/contracts';
import { useI18n } from '@/i18n/client';
import { api } from '@/lib/api-client';
import { fill } from '@/lib/format';
import { Button, Field, Input, Notice, ui } from '@/components/ui';
import { Dialog, DialogActions } from '@/components/ui/dialog';
import { useSubmit } from '@/components/ui/use-submit';

const ENDPOINT: Record<ImportKind, string> = { people: '/users/imports/people', enrolments: '/users/imports/enrolments', rooms: '/campus/imports/rooms', timetable: '/timetable/imports/timetable' };
/** Counts that mean the import would change something. */
const CHANGES = ['create', 'update', 'newBuildings', 'newCourses', 'enrol', 'remove', 'instructors'];
const SHOWN_ERRORS = 100;

/** Loads real data from a spreadsheet: check the file first, read what will happen, then import. */
export function ImportCsv({ kind }: { kind: ImportKind }) {
  const { m, f } = useI18n();
  const t = m.imports;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [option, setOption] = useState(kind === 'people');
  const [result, setResult] = useState<ImportResult | null>(null);
  const { busy, flash, setFlash, run } = useSubmit();
  const columns = IMPORT_COLUMNS[kind];
  const changes = result ? CHANGES.some((k) => (result.counts[k] ?? 0) > 0) : false;

  const reset = () => {
    setFile(null);
    setResult(null);
    setFlash(null);
  };
  const send = async (apply: boolean) => {
    if (!file) return;
    const extra = kind === 'people' ? { sendWelcome: option } : kind === 'enrolments' ? { replace: option } : {};
    const r = await run(() => api<ImportResult>(ENDPOINT[kind], { method: 'POST', body: { csv: file.csv, apply, ...extra } }));
    if (r) setResult(r);
    if (r?.applied) router.refresh();
  };
  const template = () => {
    const url = URL.createObjectURL(new Blob([`\uFEFF${[...columns.required, ...columns.optional].join(',')}\r\n`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `modaragna-${kind}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <Button onClick={() => { reset(); setOpen(true); }}>
        <FileUp size={16} aria-hidden />
        {t[kind]}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)} title={t[`${kind}Title`]} description={t[`${kind}Lead`]} wide>
        <form method="post" className={ui.formGrid} onSubmit={(e) => { e.preventDefault(); void send(!!result); }}>
          {flash ? <Notice tone={flash.tone} live>{flash.text}</Notice> : null}
          {result ? (
            <>
              <Notice tone={result.applied ? 'ok' : changes ? 'info' : 'warn'} live>
                {result.applied ? t.done : changes ? t.checked : t.nothing}
              </Notice>
              <table className={ui.table}>
                <caption className="visually-hidden">{file?.name}</caption>
                <tbody>
                  {Object.entries(result.counts)
                    .filter(([k, n]) => n > 0 || k === 'create')
                    .map(([k, n]) => (
                      <tr key={k}>
                        <td>{(t as Record<string, string>)[`count_${k}`] ?? k}</td>
                        <td className={ui.num}>{f.number(n)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {result.applied && kind === 'people' && option && (result.counts.create ?? 0) > 0 ? <p className={ui.hint}>{t.welcomeNote}</p> : null}
              {result.errors.length ? (
                <>
                  <Notice tone="warn">{fill(result.applied ? t.skipped : t.problems, { n: f.number(result.errors.length) })}</Notice>
                  <div className={ui.tableWrap} style={{ maxBlockSize: 220, overflow: 'auto' }} tabIndex={0}>
                    <table className={ui.table}>
                      <tbody>
                        {result.errors.slice(0, SHOWN_ERRORS).map((x, i) => (
                          <tr key={i}>
                            <td style={{ whiteSpace: 'nowrap' }}>{fill(t.line, { n: x.line })}</td>
                            <td><bdi>{x.value}</bdi></td>
                            <td>{(t as Record<string, string>)[`reason_${x.reason}`] ?? x.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {result.errors.length > SHOWN_ERRORS ? <p className={ui.hint}>{fill(t.more, { n: f.number(result.errors.length - SHOWN_ERRORS) })}</p> : null}
                </>
              ) : null}
            </>
          ) : (
            <>
              <Field label={t.file} htmlFor={`imp-${kind}`} hint={t.fileHint}>
                <Input
                  id={`imp-${kind}`}
                  type="file"
                  accept=".csv,text/csv"
                  required
                  onChange={async (e) => {
                    const picked = e.target.files?.[0];
                    setFile(picked ? { name: picked.name, csv: await picked.text() } : null);
                  }}
                />
              </Field>
              <dl className={ui.hint} style={{ margin: 0, display: 'grid', gap: '0.375rem' }}>
                {(['required', 'optional'] as const).map((k) => (
                  <div key={k}>
                    <dt style={{ fontWeight: 600 }}>{t[k]}</dt>
                    <dd style={{ margin: 0 }}><code dir="ltr">{columns[k].join(', ')}</code></dd>
                  </div>
                ))}
              </dl>
              <div>
                <Button type="button" size="small" variant="ghost" onClick={template}>
                  <Download size={14} aria-hidden />
                  {t.template}
                </Button>
              </div>
              {kind === 'people' || kind === 'enrolments' ? (
                <div>
                  <label className={ui.checkbox}>
                    <input type="checkbox" checked={option} onChange={(e) => setOption(e.target.checked)} />
                    {kind === 'people' ? t.sendWelcome : t.replace}
                  </label>
                  {kind === 'enrolments' ? <p className={ui.hint}>{t.replaceHint}</p> : null}
                </div>
              ) : null}
            </>
          )}
          <DialogActions>
            {result ? <Button type="button" onClick={reset} disabled={busy}>{t.another}</Button> : <Button type="button" onClick={() => setOpen(false)}>{m.common.cancel}</Button>}
            {result?.applied ? (
              <Button type="button" variant="primary" onClick={() => setOpen(false)}>{m.common.done}</Button>
            ) : (
              <Button type="submit" variant="primary" busy={busy} disabled={!file || (!!result && !changes)}>{result ? t.apply : t.check}</Button>
            )}
          </DialogActions>
        </form>
      </Dialog>
    </>
  );
}
