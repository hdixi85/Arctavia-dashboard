import { requireArea } from '@/lib/auth';

/** Kiment tartalmak – a Játékok terület része (közvetlen linkkel sem látszik jog nélkül). */
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireArea('jatekok');
  return children;
}
