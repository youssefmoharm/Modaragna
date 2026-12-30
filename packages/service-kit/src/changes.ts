/** The fields that differ between two versions of a record, for the audit log: only what changed, old and new. */
export function changedFields(before: Record<string, unknown>, after: Record<string, unknown>, fields: readonly string[]) {
  const plain = (v: unknown) => (v instanceof Date ? v.toISOString() : (v ?? null));
  const different = fields.filter((k) => JSON.stringify(plain(before[k])) !== JSON.stringify(plain(after[k])));
  const pick = (o: Record<string, unknown>) => Object.fromEntries(different.map((k) => [k, plain(o[k])]));
  return { before: pick(before), after: pick(after) };
}
