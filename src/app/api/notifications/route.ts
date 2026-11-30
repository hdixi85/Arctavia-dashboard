import { notificationsFor, unreadCount } from '@/lib/reminders';
import { route } from '@/lib/http';
export const GET = route(async (_r, u) => Response.json({ items: await notificationsFor(u.id), unread: await unreadCount(u.id) }));
