import { requireArea } from '@/lib/auth';

/** Tesztelés: Admin, Csapattag (QA-beérkező) és Tesztelő (csak a saját feladatai). */
export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireArea('teszteles');
  return children;
}
