import { z } from 'zod';
import { createInvitation, inviteLink, listInvitations, listUsers, resetUserPassword, revokeInvitation, sendInvitationEmail, setUserActive, setUserRole } from '@/lib/users';
import { body, route } from '@/lib/http';
import { adminResetMfa, setMfaRequired } from '@/lib/mfa';
import { baseUrl } from '@/lib/mail/gmail-oauth';

const ROLE = z.enum(['admin', 'csapattag', 'kozremukodo', 'olvaso', 'tesztelo']);
const TABS = z.array(z.enum(['projektek', 'jatekok', 'kreatorok'])).max(3).optional();
const B = z.discriminatedUnion('type', [
  z.object({ type: z.literal('invite'), email: z.string().max(200), name: z.string().max(100), role: ROLE, tabs: TABS }),
  z.object({ type: z.literal('invite_send'), id: z.string().uuid(), token: z.string().max(100), confirm: z.literal(true) }),
  z.object({ type: z.literal('invite_revoke'), id: z.string().uuid() }),
  z.object({ type: z.literal('role'), id: z.string().uuid(), role: ROLE, tabs: TABS }),
  z.object({ type: z.literal('active'), id: z.string().uuid(), active: z.boolean() }),
  z.object({ type: z.literal('reset'), id: z.string().uuid() }),
  z.object({ type: z.literal('mfa_reset'), id: z.string().uuid() }),
  z.object({ type: z.literal('mfa_required'), on: z.boolean() }),
]);
/** Felhasználók és meghívók – csak admin. */
export const GET = route(async () => Response.json({ items: await listUsers(), invitations: await listInvitations() }), { admin: true });
export const POST = route(async (req, u) => {
  const b = B.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen kérés.' }, { status: 400 });
  const d = b.data;
  if (d.type === 'invite') { const r = await createInvitation(d, u.id); return Response.json({ ok: true, id: r.id, token: r.token, link: inviteLink(baseUrl(req), r.token), external: r.external }); }
  if (d.type === 'invite_send') { await sendInvitationEmail(d.id, d.token, baseUrl(req), u.id); return Response.json({ ok: true }); }
  if (d.type === 'invite_revoke') { await revokeInvitation(d.id, u.id); return Response.json({ ok: true }); }
  if (d.type === 'role') { await setUserRole(d.id, d.role, d.tabs, u.id); return Response.json({ ok: true }); }
  if (d.type === 'active') { await setUserActive(d.id, d.active, u.id); return Response.json({ ok: true }); }
  if (d.type === 'mfa_reset') { await adminResetMfa(d.id, u.id); return Response.json({ ok: true }); }
  if (d.type === 'mfa_required') { await setMfaRequired(d.on, u.id); return Response.json({ ok: true }); }
  return Response.json({ tempPassword: await resetUserPassword(d.id, u.id) });
}, { admin: true });
