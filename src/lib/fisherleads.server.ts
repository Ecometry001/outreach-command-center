// Reads the FisherLeads feed of newly launched stores (https://fisherleads.com/v1, bearer-key API).
// The key is sent with each call by the owner's ops endpoint and is never stored in code.
const BASE = 'https://fisherleads.com/v1';
const FILTERS = ['platform', 'country', 'site_type', 'niche', 'tech', 'has_email', 'seen_after', 'seen_before', 'launched_after', 'launched_before', 'page', 'page_size'] as const;

export async function fisherTask(p: Record<string, unknown>): Promise<Response> {
  const key = String(p['key'] ?? '').trim();
  if (!/^fk_[A-Za-z0-9_-]{16,}$/.test(key)) return Response.json({ error: 'a FisherLeads API key is required' }, { status: 400 });

  const what = String(p['what'] ?? 'leads');
  let path: string;
  if (what === 'me') path = '/me';
  else if (what === 'lead') {
    const domain = String(p['domain'] ?? '').toLowerCase().replace(/[^a-z0-9.-]/g, '');
    if (!domain) return Response.json({ error: 'domain is required' }, { status: 400 });
    path = `/leads/${domain}`;
  } else {
    const filters = (p['filters'] ?? {}) as Record<string, unknown>;
    const query = new URLSearchParams();
    for (const k of FILTERS) if (filters[k] !== undefined && filters[k] !== '') query.set(k, String(filters[k]));
    if (!query.has('page_size')) query.set('page_size', '5'); // small by default: every call counts against the monthly allowance
    path = `/leads?${query}`;
  }

  try {
    const r = await fetch(BASE + path, { headers: { authorization: `Bearer ${key}`, accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    const text = await r.text();
    let body: unknown;
    try { body = JSON.parse(text); } catch { body = text.slice(0, 500); }
    return Response.json({ status: r.status, body });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
