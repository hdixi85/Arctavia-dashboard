import { requireArea } from '@/lib/auth';

/** Hozzáférés: csak akinek a szerepe engedi (ma) – közvetlen linkkel sem látszik. */
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireArea('ma');
  return children;
}
