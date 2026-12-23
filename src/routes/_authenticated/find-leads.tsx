import { createFileRoute, Link } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Radar, Search, Square, UsersRound } from 'lucide-react';
import { Shell } from '@/features/outreach/shell';
import { pageHead } from '@/features/outreach/data';
import { Heading, useAction, when } from '@/features/outreach/ui';
import { COUNTRIES, NICHES } from '@/lib/leads';
import { continueSearch, listSearches, startSearch, stopSearch, type LeadSearch } from '@/lib/leads.functions';

export const Route = createFileRoute('/_authenticated/find-leads')({ head: () => pageHead('Find leads'), component: Page });

const KEY = ['lead-searches'];
const countryName = (code: string) => (code ? COUNTRIES.find(c => c[0] === code)?.[1] ?? code : 'Any country');

function Page() {
  const query = useQueryClient();
  const { run, busy } = useAction();
  const searches = useQuery({ queryKey: KEY, queryFn: () => listSearches() });
  const [niche, setNiche] = useState('jewelry');
  const [words, setWords] = useState('');
  const [country, setCountry] = useState('US');
  const [target, setTarget] = useState(50);
  const running = searches.data?.find(s => s.status === 'running');
  const runningId = running?.id;

  // While the page is open it keeps the search moving; when it is closed the background job carries on, a bit slower.
  useEffect(() => {
    if (!runningId) return;
    let open = true;
    void (async () => {
      while (open) {
        const started = Date.now();
        try {
          const row = await continueSearch({ data: { id: runningId } });
          if (!open) return;
          query.setQueryData<LeadSearch[]>(KEY, old => old?.map(s => (s.id === row.id ? row : s)));
          if (row.status !== 'running') { void query.invalidateQueries({ queryKey: ['workspace'] }); return; }
        } catch { /* connection blip: try again below */ }
        await new Promise(r => setTimeout(r, Date.now() - started < 4000 ? 8000 : 500));
      }
    })();
    return () => { open = false; };
  }, [runningId, query]);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    const row = await run(() => startSearch({ data: { niche, words, country, target } }), 'Search started');
    if (row) query.setQueryData<LeadSearch[]>(KEY, old => [row, ...(old ?? [])]);
    else await query.invalidateQueries({ queryKey: KEY });
  }
  const past = searches.data?.filter(s => s.id !== runningId) ?? [];

  return (
    <Shell title="Find leads">
      <Heading eyebrow="NEW STORES FOR YOU" title="Find leads" text="Pick what the stores sell and where they are. We find real Shopify stores, collect the contact email each one publishes, and save them to a new list." />
      <section className="panel content-panel" style={{ marginBottom: 20 }}>
        {running ? <>
          <div className="field-heading"><Radar size={15} /> Searching: {running.niche}, {countryName(running.country)}</div>
          <p style={{ fontSize: 22, margin: '8px 0' }}><strong>{running.found}</strong> of {running.target} leads found</p>
          <div role="progressbar" aria-label="Leads found" aria-valuenow={running.found} aria-valuemin={0} aria-valuemax={running.target} style={{ height: 10, borderRadius: 5, background: 'var(--muted)', overflow: 'hidden', margin: '8px 0' }}><div style={{ height: '100%', width: `${(100 * running.found) / running.target}%`, background: 'var(--primary)', transition: 'width .4s' }} /></div>
          <p className="variable-help" aria-live="polite">{running.note || `${running.checked} stores checked so far. You can leave this page: the search carries on, just slower.`}</p>
          <button className="button secondary" disabled={busy} onClick={async () => { await run(() => stopSearch({ data: { id: running.id } }), 'Search stopped'); await query.invalidateQueries({ queryKey: KEY }); }}><Square size={13} />Stop and keep what was found</button>
        </> : <form onSubmit={start}>
          <div className="record-grid">
            <label className="form-field">What do they sell?<select value={niche} onChange={e => setNiche(e.target.value)}>{NICHES.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}<option value="own">Something else (type it)</option></select></label>
            <label className="form-field">Country<select value={country} onChange={e => setCountry(e.target.value)}>{COUNTRIES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
            <label className="form-field">How many leads?<select value={target} onChange={e => setTarget(Number(e.target.value))}>{[25, 50, 100, 200].map(n => <option key={n}>{n}</option>)}</select></label>
          </div>
          {niche === 'own' && <label className="form-field">Products, separated by commas<input required minLength={3} maxLength={200} placeholder="dog collars, leashes" value={words} onChange={e => setWords(e.target.value)} /></label>}
          <button className="button primary" disabled={busy || searches.isPending}><Search size={14} />{busy ? 'Starting…' : 'Find leads'}</button>
          <p className="variable-help" style={{ marginTop: 10 }}>Up to 5 searches in 24 hours. Stores already in your workspace and people on your do-not-contact list are left out. Nothing is emailed until you start a campaign.</p>
        </form>}
      </section>
      <section className="panel content-panel">
        <div className="field-heading"><UsersRound size={15} /> Your searches</div>
        {searches.isError ? <p className="error-note">Could not load your searches. <button onClick={() => searches.refetch()}>Try again</button></p> : searches.isPending ? <p className="variable-help">Loading…</p> : !past.length ? <p className="variable-help">Finished searches will show here.</p>
          : past.map(s => <div className="settings-row" key={s.id}><div><strong>{s.niche}, {countryName(s.country)}: {s.found} leads</strong><p>{when(s.created_at)} · {s.checked} stores checked{s.note ? ` · ${s.note}` : ''}</p></div>{s.list_id && s.found > 0 && <Link className="button secondary" to="/lists">Open lists</Link>}</div>)}
      </section>
    </Shell>
  );
}
