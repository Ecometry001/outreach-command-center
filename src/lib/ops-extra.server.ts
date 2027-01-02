// Extra tasks for the owner's ops endpoint (auth is checked in the route before this runs).
import type { SupabaseClient } from '@supabase/supabase-js';

type P = Record<string, unknown>;
export async function extraTask(task: string, p: P, db: SupabaseClient): Promise<Response | null> {
  if (task === 'pzwrite') {
    const { writePersonal } = await import('./personal-email.server');
    return Response.json(await writePersonal(db, Math.min(58000, Number(p['ms'] ?? 55000)), Number(p['concurrency'] ?? 6), Number(p['offset'] ?? 0)));
  }
  if (task === 'pzone') {
    const { writeOne } = await import('./personal-email.server');
    try { return Response.json(await writeOne({ id: '', email: String(p['email'] ?? ''), company: String(p['company'] ?? ''), website: String(p['website'] ?? ''), custom_fields: (p['fields'] as Record<string, string>) ?? {} })); }
    catch (e) { return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 }); }
  }
  if (task === 'pz_mark') { // marks every active contact of a list for a personal email
    const list = String(p['list_id'] ?? ''); let n = 0;
    for (;;) {
      const { data } = await db.from('contacts').select('id,custom_fields').eq('list_id', list).eq('status', 'active').is('custom_fields->>pz_want', null).limit(500);
      const rows = (data ?? []) as { id: string; custom_fields: Record<string, string> | null }[];
      if (!rows.length) break;
      await Promise.all(rows.map(r => db.from('contacts').update({ custom_fields: { ...(r.custom_fields ?? {}), pz_want: '1' } }).eq('id', r.id)));
      n += rows.length;
    }
    return Response.json({ marked: n });
  }
  if (task === 'pz_setup') { // the live campaign that sends each store its own written email
    const { PZ_CAMPAIGN } = await import('./personal-email.server');
    const own = String(p['owner'] ?? '');
    const { data: exists } = await db.from('campaigns').select('id').eq('id', PZ_CAMPAIGN).maybeSingle();
    if (!exists) {
      const { error } = await db.from('campaigns').insert({ id: PZ_CAMPAIGN, user_id: own, name: 'New Stores: personal note (StoreRadar)', state: 'active', timezone: 'Africa/Lagos', days: [0, 1, 2, 3, 4, 5, 6], start_hour: 0, end_hour: 24, min_gap: 1, max_gap: 1, duration_minutes: 120, interval_seconds: 20, ab_auto_winner: false, skip_contacted: true } as never);
      if (error) return Response.json({ step: 'campaign', error: error.message }, { status: 500 });
      const { error: e2 } = await db.from('campaign_steps').insert([
        { campaign_id: PZ_CAMPAIGN, user_id: own, position: 0, wait_days: 0, subject: '{{pz_subject}}', body: '{{pz_body}}' },
        { campaign_id: PZ_CAMPAIGN, user_id: own, position: 1, wait_days: 3, subject: '{{pz_subject}}', body: 'Hi {{pz_name|there}},\n\nJust bringing this back to the top of your inbox in case it got buried over the holidays.\n\nI\'d still love to share that feedback for {{scan_store|your store}}, to help you build a strong foundation going into 2027. Would that be okay?' },
      ] as never);
      if (e2) return Response.json({ step: 'steps', error: e2.message }, { status: 500 });
    }
    const { data: inbs } = await db.from('inboxes').select('id').eq('user_id', own).eq('active', true);
    const { error: e3 } = await db.from('campaign_inboxes').upsert(((inbs ?? []) as { id: string }[]).map(i => ({ campaign_id: PZ_CAMPAIGN, inbox_id: i.id, user_id: own, next_send_at: new Date().toISOString() })) as never, { onConflict: 'campaign_id,inbox_id', ignoreDuplicates: true });
    if (e3) return Response.json({ step: 'inboxes', error: e3.message }, { status: 500 });
    // contacts already written join now
    let enrolled = 0;
    for (let from = 0; ; from += 500) {
      const { data } = await db.from('contacts').select('id').eq('user_id', own).eq('custom_fields->>pz_ok', '1').range(from, from + 499);
      const ids = ((data ?? []) as { id: string }[]).map(r => r.id);
      if (!ids.length) break;
      const { error: e4, count } = await db.from('enrollments').upsert(ids.map(id => ({ campaign_id: PZ_CAMPAIGN, contact_id: id, user_id: own, due_at: new Date().toISOString(), status: 'pending', step_position: 0 })) as never, { onConflict: 'campaign_id,contact_id', ignoreDuplicates: true, count: 'exact' });
      if (e4) return Response.json({ step: 'enroll', error: e4.message }, { status: 500 });
      enrolled += count ?? 0;
    }
    return Response.json({ campaign: PZ_CAMPAIGN, inboxes: (inbs ?? []).length, enrolled });
  }
  if (task === 'pz_stats') {
    const { PZ_CAMPAIGN } = await import('./personal-email.server');
    const list = String(p['list_id'] ?? '');
    const [w, d, ok, sent, inb] = await Promise.all([
      db.from('contacts').select('id', { count: 'exact', head: true }).eq('list_id', list).eq('custom_fields->>pz_want', '1'),
      db.from('contacts').select('id', { count: 'exact', head: true }).eq('list_id', list).not('custom_fields->>pz_at', 'is', null),
      db.from('contacts').select('id', { count: 'exact', head: true }).eq('list_id', list).eq('custom_fields->>pz_ok', '1'),
      db.from('sent_emails').select('id', { count: 'exact', head: true }).eq('campaign_id', PZ_CAMPAIGN),
      db.from('inboxes').select('signature').limit(60),
    ]);
    return Response.json({ marked: w.count, written_or_skipped: d.count, written_ok: ok.count, sent: sent.count, signatures: [...new Set(((inb.data ?? []) as { signature: string }[]).map(i => (i.signature ?? '').slice(0, 60)))] });
  }
  if (task === 'upload') { // puts a file (base64) into the public "showcase" storage bucket; returns its public address
    const path = String(p['path'] ?? '').replace(/[^a-z0-9._/-]/gi, '');
    if (!path || typeof p['b64'] !== 'string') return Response.json({ error: 'path and b64 are required' }, { status: 400 });
    const bytes = Uint8Array.from(atob(String(p['b64'])), c => c.charCodeAt(0));
    const { error } = await db.storage.from('showcase').upload(path, bytes, { contentType: String(p['type'] ?? 'application/octet-stream'), upsert: true, cacheControl: '31536000' });
    if (error) return Response.json({ error: error.message }, { status: 500 });
    return Response.json({ url: db.storage.from('showcase').getPublicUrl(path).data.publicUrl, bytes: bytes.length });
  }
  if (task === 'notify_now') {
    const { checkAndNotify } = await import('./notify.server');
    return Response.json(await checkAndNotify(db));
  }
  if (task === 'scan_audit') { // read-only check of what our emails said about each store versus what the store sells now
    const { scanAudit } = await import('./scan-audit.server');
    return Response.json(await scanAudit(db, p));
  }
  if (task === 'pz_redo') { // re-checks personal notes that have not been sent yet with the corrected writer
    const { pzRedo } = await import('./pz-redo.server');
    return Response.json(await pzRedo(db, p));
  }
  if (task === 'scan_redo') { // re-reads stores with a waiting email using the corrected scan
    const { scanRedo } = await import('./scan-redo.server');
    return Response.json(await scanRedo(db, p));
  }
  if (task === 'fisher') { // pulls newly launched stores from FisherLeads with the owner's own key (sent per call, never stored)
    const { fisherTask } = await import('./fisherleads.server');
    return fisherTask(p);
  }
  if (task === 'partner') { // the partnership campaign: mode plan | build | launch | status
    const { partnerLaunch } = await import('./partner-launch.server');
    return partnerLaunch(db, p);
  }
  if (task === 'guard_probe' || task === 'ai_probe' || task === 'mail_probe') { // read-only health checks: the per-inbox send cap, whether the AI works, and whether each inbox can sign in to Gmail
    const checks = await import('./ops-checks.server');
    if (task === 'mail_probe') return Response.json(await checks.mailProbe(db, Math.max(0, Number(p['offset'] ?? 0)), Math.min(30, Math.max(1, Number(p['limit'] ?? 20)))));
    return Response.json(task === 'guard_probe' ? await checks.guardProbe(db) : await checks.aiProbe());
  }
  return null;
}
