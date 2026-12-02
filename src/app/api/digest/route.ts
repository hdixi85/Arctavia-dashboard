import { currentDigest, digestRecipients, recentDigests } from '@/lib/digest';
import { route } from '@/lib/http';

/** A csapat-összefoglaló aktuális tervezete, a korábban elküldöttek és a címzettek. */
export const GET = route(async () => Response.json({ current: await currentDigest(), recent: await recentDigests(5), recipients: await digestRecipients() }));
