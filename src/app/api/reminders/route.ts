import { createReminder, upcomingReminders } from '@/lib/reminders';
import { ReminderSchema } from '@/lib/schemas';
import { body, route } from '@/lib/http';
export const GET = route(async () => Response.json({ items: await upcomingReminders() }));
export const POST = route(async (req, u) => {
  const b = ReminderSchema.safeParse(await body(req));
  if (!b.success) return Response.json({ error: 'Érvénytelen emlékeztető.' }, { status: 400 });
  return Response.json({ id: await createReminder(b.data, u.id) });
});
