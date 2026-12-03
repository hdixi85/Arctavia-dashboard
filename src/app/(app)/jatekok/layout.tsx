import { requireArea } from '@/lib/auth';

/** Hozzáférés: csak akinek a szerepe engedi (jatekok) – közvetlen linkkel sem látszik. */
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireArea('jatekok');
  return children;
}
