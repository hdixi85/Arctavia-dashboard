import { notFound, redirect } from 'next/navigation';
import { TopBar } from '@/components/TopBar';
import { ProjectView } from '@/components/ProjectView';
import { financeDefaults, getProject, openSuggestions, withoutFinance, withoutMail } from '@/lib/projects';
import { requirePageUser } from '@/lib/auth';
import { canSendMail } from '@/lib/permissions';
import { hasArea } from '@/lib/permissions';
import { listAnalyses } from '@/lib/market';
import { evaluationForProject } from '@/lib/evaluation';
import { psBriefForProject } from '@/lib/publisher-score';
import Link from 'next/link';
import { DeskStepsCard } from '@/components/DeskStepsCard';
import { AdviceCard } from '@/components/GameIntel';
import { deskSteps } from '@/lib/desk-steps';
import { gameOfProject, intelFor } from '@/lib/game-intel';
import { ownLaunchCurve } from '@/lib/launch-curve';

const UUID = /^[0-9a-f-]{36}$/i;
/** Projekt részletei; a Futó projektek és az Asztalon fül is ezt használja. */
export async function ProjectPage({ id, tab }: { id: string; tab: 'futo' | 'asztalon' }) {
  if (!UUID.test(id)) notFound();
  const raw = await getProject(id);
  if (!raw) notFound();
  const user = await requirePageUser();
  const mail = hasArea(user, 'levelek');
  const d0 = mail ? raw : withoutMail(raw);
  const d = canSendMail(user) ? d0 : withoutFinance(d0);
  if (d.project.kind !== tab) redirect(`/${d.project.kind === 'asztalon' ? 'asztalon' : 'projektek'}/${id}`);
  const back = tab === 'asztalon' ? '/asztalon' : '/projektek';
  const [suggestions0, analyses, evaluation, ps] = await Promise.all([openSuggestions(id), listAnalyses(id), evaluationForProject(id), psBriefForProject(id)]);
  const suggestions = mail ? suggestions0 : [];
  let finance;
  // Dani 2026-12-19 (A): az üzleti kalkulációt (csapatköltség, forgatókönyvek) csak Admin és Csapattag látja / szerkeszti
  if (d.project.kind === 'asztalon' && canSendMail(user)) {
    const { settings, defaults } = await financeDefaults();
    finance = {
      projectId: id, inputs: d.finance?.inputs ?? null, version: d.finance?.version ?? null, savedAt: d.finance?.created_at ?? null, defaults,
      basis: { teamMonthlyCostHuf: settings.teamMonthlyCostHuf, teamSize: settings.teamSize, hoursPerPersonMonth: settings.hoursPerPersonMonth },
      marketEvidence: d.project.market_evidence, model: d.project.business_model,
      curve: user.role === 'admin' ? await ownLaunchCurve() : ('rejtett' as const),
    };
  }
  // tanács + adatok az Asztalon (Dani 2026-12-29) – levelekből készül, ezért csak Admin / Csapattag
  const gameId = tab === 'asztalon' && mail && canSendMail(user) ? await gameOfProject(id) : null;
  const [intel, steps] = gameId ? await Promise.all([intelFor(gameId), deskSteps(gameId)]) : [null, null];
  return (
    <>
      <TopBar title={d.project.name} back={back} />
      {intel && <div className="stack" style={{ marginBottom: 12 }}>{steps && <DeskStepsCard s={JSON.parse(JSON.stringify(steps))} admin={user.role === 'admin'} />}<AdviceCard a={intel.advice} at={intel.adviceAt} waiting={intel.onDesk} />
        <Link className="lnk small" href={`/jatekok/${gameId}#megtudtuk`} data-testid="project-game-intel">Amit eddig megtudtunk a játékról ›</Link></div>}
      <ProjectView key={`${d.project.updated_at}-${d.finance?.version ?? 0}`} data={JSON.parse(JSON.stringify({ ...d, suggestions, analyses, evaluation, ps }))} finance={finance && JSON.parse(JSON.stringify(finance))} />
    </>
  );
}
