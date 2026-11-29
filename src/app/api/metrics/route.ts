import { metrics } from '@/lib/send';
import { route } from '@/lib/http';
export const GET = route(async () => Response.json(await metrics(30)));
