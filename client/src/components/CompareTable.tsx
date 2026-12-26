import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../i18n/I18n';
import { connectorLabel, L, listSep } from '../lib/format';
import type { CompareRow } from '../lib/types';
import { useMoney } from '../state/currency';

const copy = {
  ar: { title: 'قارن المنتجات', name: 'المنتج', capacity: 'السعة', power: 'القدرة القصوى', ports: 'المنافذ', weight: 'الوزن', flight: 'في الطائرة', price: 'السعر', rule: { cabin: 'مسموح في المقصورة', approval: 'بموافقة شركة الطيران', no: 'غير مسموح' } },
  en: { title: 'Compare the products', name: 'Product', capacity: 'Capacity', power: 'Maximum power', ports: 'Ports', weight: 'Weight', flight: 'On a plane', price: 'Price', rule: { cabin: 'Allowed in the cabin', approval: 'With airline approval', no: 'Not allowed' } },
};

/** A category's products side by side; only the columns some product has a value for. Same table as the server render. */
export function CompareTable({ rows }: { rows?: CompareRow[] }) {
  const { lang, p } = useI18n();
  const money = useMoney();
  if (!rows?.length) return null;
  const c = copy[lang];
  const cols: { head: string; cell: (r: CompareRow) => ReactNode }[] = [
    { head: c.name, cell: (r) => <Link to={p(`/p/${r.slug}`)}>{L(r.name, lang)}</Link> },
    { head: c.capacity, cell: (r) => (r.capacityMah ? <bdi>{r.capacityMah.toLocaleString('en-US')} mAh</bdi> : null) },
    { head: c.power, cell: (r) => (r.powerW ? <bdi>{r.powerW}W</bdi> : null) },
    { head: c.ports, cell: (r) => L(r.ports, lang) || r.connectors.map((x) => connectorLabel(x, lang)).join(listSep(lang)) || null },
    { head: c.weight, cell: (r) => L(r.weight, lang) || null },
    { head: c.flight, cell: (r) => (r.flight ? c.rule[r.flight] : null) },
    { head: c.price, cell: (r) => money(r.price) },
  ];
  const shown = cols.filter((col) => rows.some((r) => col.cell(r)));
  return (
    <section className="container cx-compare" aria-labelledby="cx-compare-title" data-testid="compare-table">
      <h2 id="cx-compare-title" className="cx-display">
        {c.title}
      </h2>
      <div className="cx-compare__scroll" tabIndex={0} role="group" aria-labelledby="cx-compare-title">
        <table>
          <thead>
            <tr>
              {shown.map((col) => (
                <th key={col.head} scope="col">
                  {col.head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.slug}>
                {shown.map((col, i) =>
                  i ? (
                    <td key={col.head}>{col.cell(r) ?? '—'}</td>
                  ) : (
                    <th key={col.head} scope="row">
                      {col.cell(r)}
                    </th>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
