import { ProjectPage } from '@/components/projectPage';
export const dynamic = 'force-dynamic';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ProjectPage id={(await params).id} tab="asztalon" />;
}
