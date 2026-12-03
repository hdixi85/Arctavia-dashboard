import { redirect } from 'next/navigation';
import { requirePageUser } from '@/lib/auth';
import { homeOf } from '@/lib/permissions';

export const dynamic = 'force-dynamic';
/** Kezdőoldal a szerep szerint (Admin / Csapattag: Levelek, mint eddig). */
export default async function Home() { redirect(homeOf(await requirePageUser())); }
