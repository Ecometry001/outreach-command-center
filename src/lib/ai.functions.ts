import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';

const access = z.enum(['read', 'full']);
const request = z.object({ client_id: z.string().min(1).max(200), redirect_uri: z.string().min(1).max(500) });

export const getAiRequest = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => request.parse(d)).handler(async ({ data, context }) => {
  const { findClient } = await import('./ai-auth.server');
  const client = await findClient(data.client_id, data.redirect_uri);
  return { name: client.name, email: String(context.claims['email'] ?? '') };
});
export const approveAi = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth])
  .inputValidator(d => request.extend({ code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/), access }).parse(d))
  .handler(async ({ data, context }) => {
    const { createGrant } = await import('./ai-auth.server');
    return { code: await createGrant(context.userId, data) };
  });
export const getAiConnections = createServerFn({ method: 'GET' }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { listConnections } = await import('./ai-auth.server');
  return listConnections(context.userId);
});
export const disconnectAi = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ id: z.string().uuid() }).parse(d)).handler(async ({ data, context }) => {
  const { removeConnection } = await import('./ai-auth.server');
  await removeConnection(context.userId, data.id);
  return { ok: true };
});
export const createAiKey = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(d => z.object({ name: z.string().trim().min(1).max(80), access }).parse(d)).handler(async ({ data, context }) => {
  const { createKey } = await import('./ai-auth.server');
  return { key: await createKey(context.userId, data.name, data.access) };
});
