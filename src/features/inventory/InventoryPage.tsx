import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Plus, Search, Pill, Snowflake, Download } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { useAsync, useDebounced } from '@/hooks/useAsync';
import { inventoryService, type MedicineSummary } from '@/services/inventory';
import { MEDICINE_CATEGORIES } from '@/domain/constants';
import { EXPIRY_BANDS } from '@/domain/expiry';
import {
  Button, Card, EmptyState, ErrorState, ExpiryBadge, Input, LoadingState, PageHeader, Select, StockBadge, TableWrap, Toolbar, Badge, Checkbox,
} from '@/components/ui';
import { downloadCSV, fmtDate, fmtNum, toCSV } from '@/lib/format';

export function InventoryPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [archived, setArchived] = useState(false);
  const q = useDebounced(search);
  const category = params.get('category') ?? '';
  const expiry = params.get('expiry') ?? '';
  const stock = params.get('stock') ?? '';
  const data = useAsync(() => inventoryService.snapshot(archived), [archived]);

  const setFilter = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (data.data ?? []).filter((m) =>
      (!term || [m.name, m.generic_name, m.brand_name, m.manufacturer, ...m.batches.map((b) => b.batch_number)]
        .some((v) => v?.toLowerCase().includes(term))) &&
      (!category || m.category === category) &&
      (!expiry || m.nearestBand === expiry) &&
      (!stock || m.stockLevel === stock),
    );
  }, [data.data, q, category, expiry, stock]);

  const exportCsv = () =>
    downloadCSV(`inventory-${new Date().toISOString().slice(0, 10)}.csv`, toCSV(rows.map((m) => ({
      name: m.name, generic: m.generic_name, brand: m.brand_name, category: m.category, form: m.dosage_form, strength: m.strength,
      usable: m.usableQuantity, held: m.totalQuantity, min: m.min_stock_threshold, nearest_expiry: m.nearestExpiry, batches: m.batches.length,
    }))));

  return (
    <>
      <PageHeader
        title="Medicine inventory"
        description="Batch-level stock for your facility. Quantities change only through recorded stock movements, so every change is traceable."
        actions={<>
          <Button variant="secondary" icon={<Download className="h-4 w-4" />} onClick={exportCsv} disabled={!rows.length}>Export CSV</Button>
          {can('inventory.edit') && <Link to="/inventory/new"><Button icon={<Plus className="h-4 w-4" />}>Add medicine</Button></Link>}
        </>}
      />
      <Card>
        <Toolbar>
          <div className="relative flex-1 sm:min-w-[220px]">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-ink-3" aria-hidden />
            <Input aria-label="Search medicines" placeholder="Search name, generic, batch…" className="pl-9" value={search}
              onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select aria-label="Category" className="sm:w-44" value={category} placeholder="All categories" options={MEDICINE_CATEGORIES} onChange={(e) => setFilter('category', e.target.value)} />
          <Select aria-label="Expiry status" className="sm:w-48" value={expiry} placeholder="Any expiry status"
            options={EXPIRY_BANDS.map((b) => ({ value: b.band, label: `Nearest: ${b.label}` }))} onChange={(e) => setFilter('expiry', e.target.value)} />
          <Select aria-label="Stock level" className="sm:w-40" value={stock} placeholder="Any stock level"
            options={[{ value: 'out', label: 'Out of stock' }, { value: 'low', label: 'Low stock' }, { value: 'ok', label: 'In stock' }]}
            onChange={(e) => setFilter('stock', e.target.value)} />
          <Checkbox id="archived" label="Show archived" checked={archived} onChange={setArchived} />
        </Toolbar>
        {data.loading ? <LoadingState /> : data.error ? <ErrorState message={data.error} onRetry={data.reload} /> : !data.data?.length ? (
          <EmptyState icon={<Pill className="h-6 w-6" />} title="No medicines yet"
            description="Start by adding a medicine, then record its first batch with batch number, quantity and expiry date."
            action={can('inventory.edit') ? <Link to="/inventory/new"><Button icon={<Plus className="h-4 w-4" />}>Add first medicine</Button></Link> : undefined} />
        ) : !rows.length ? (
          <EmptyState title="No medicines match these filters" action={<Button variant="secondary" size="sm" onClick={() => { setSearch(''); setParams({}); }}>Clear filters</Button>} />
        ) : (
          <>
            <TableWrap>
              <table className="table-base hidden md:table">
                <thead>
                  <tr>
                    <th>Medicine</th><th>Category</th><th className="text-right">Usable</th><th className="text-right">Min.</th>
                    <th>Stock</th><th>Nearest expiry</th><th className="text-right">Batches</th>
                  </tr>
                </thead>
                <tbody>{rows.map((m) => <Row key={m.id} m={m} />)}</tbody>
              </table>
            </TableWrap>
            <ul className="divide-y divide-line md:hidden">
              {rows.map((m) => (
                <li key={m.id}>
                  <Link to={`/inventory/${m.id}`} className="block px-4 py-3 hover:bg-navy-50">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{m.name} <span className="text-ink-3">{m.strength}</span></p>
                        <p className="text-xs text-ink-3">{m.dosage_form} · {m.category}</p>
                      </div>
                      <p className="text-right text-sm font-semibold tabular-nums">{fmtNum(m.usableQuantity)}</p>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <StockBadge level={m.stockLevel} />
                      {m.nearestExpiry && <ExpiryBadge expiry={m.nearestExpiry} />}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <p className="px-4 py-3 text-xs text-ink-3">{rows.length} of {data.data.length} medicines</p>
          </>
        )}
      </Card>
    </>
  );
}

function Row({ m }: { m: MedicineSummary }) {
  return (
    <tr>
      <td>
        <Link to={`/inventory/${m.id}`} className="font-medium text-ink hover:text-teal-700 hover:underline">{m.name}</Link>
        <span className="ml-1 text-ink-3">{m.strength} {m.dosage_form.toLowerCase()}</span>
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
          {m.generic_name}
          {m.requires_cold_chain && <Badge tone="info" icon={<Snowflake className="h-3 w-3" />}>Cold chain</Badge>}
          {m.archived && <Badge>Archived</Badge>}
        </div>
      </td>
      <td className="text-ink-2">{m.category}</td>
      <td className="text-right font-medium tabular-nums">{fmtNum(m.usableQuantity)}</td>
      <td className="text-right text-ink-3 tabular-nums">{fmtNum(m.min_stock_threshold)}</td>
      <td><StockBadge level={m.stockLevel} /></td>
      <td>{m.nearestExpiry ? <div className="flex flex-col items-start gap-1"><ExpiryBadge expiry={m.nearestExpiry} /><span className="text-xs text-ink-3">{fmtDate(m.nearestExpiry)}</span></div> : <span className="text-ink-3">—</span>}</td>
      <td className="text-right tabular-nums text-ink-2">{m.batches.length}</td>
    </tr>
  );
}
