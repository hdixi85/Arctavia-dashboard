'use client';
import type { Brief, campaignDetail } from '@/lib/marketing';

type D = NonNullable<Awaited<ReturnType<typeof campaignDetail>>>;
const CH: Record<string, string> = { discord: 'Discord', reddit: 'Reddit', tiktok: 'TikTok', youtube: 'YouTube', instagram: 'Instagram', email: 'E-mail', egyeb: 'Értékelés' };
const BRIEF: [keyof Brief, string][] = [['usp', 'USP'], ['audience', 'Célközönség'], ['cta', 'CTA'], ['storeLink', 'Store-link'], ['timezone', 'Időzóna'], ['deadline', 'Határidő'], ['embargo', 'Embargo'],
  ['materials', 'Megengedett anyagok'], ['approver', 'Jóváhagyó'], ['kpi', 'KPI'], ['language', 'Nyelv (pl. en)']];

/** A tartalom szövegként (előnézet és export). */
function asText(channel: string, c: Record<string, unknown>): string {
  const g = (k: string) => String(c[k] ?? '');
  if (channel === 'discord') return `${g('title')}\n\n${g('body')}\n\n${g('feedbackQuestion')}`;
  if (channel === 'reddit') return ((c.posts as { subreddit: string; title: string; body: string }[]) ?? []).map((p) => `[${p.subreddit}]\n${p.title}\n\n${p.body}`).join('\n\n———\n\n');
  if (channel === 'tiktok') return `Hook A: ${g('hookA')}\nHook B: ${g('hookB')}\nKépernyőszöveg: ${g('onScreenText')}\nCaption: ${g('caption')}\nCTA: ${g('cta')}`;
  if (channel === 'youtube') return `SHORTS\n${g('shortTitle')}\n${g('shortDescription')}\n\nELŐZETES\n${g('trailerTitle')}\n${g('trailerDescription')}`;
  if (channel === 'instagram') return `REELS\n${g('reelCaption')}\n\nCAROUSEL\n${((c.carousel as string[]) ?? []).map((x, i) => `${i + 1}. ${x}`).join('\n')}`;
  return JSON.stringify(c, null, 2);
}

/** Régi kampány – csak olvasható archívum; a szöveg másolható és letölthető. */
export function CampaignView({ d }: { d: D }) {
  const c = d.campaign;
  const brief = BRIEF.filter(([k]) => c.brief[k]?.trim());
  return (
    <div className="stack" data-testid="campaign">
      <div className="card stack" style={{ gap: 4 }}><b>{c.name}</b><div className="tiny muted">Állapot: {c.status} · régi kampány, csak olvasható</div></div>
      {brief.length > 0 && <div className="card"><dl className="kv small" data-testid="campaign-brief">{brief.map(([k, l]) => <div key={k} style={{ display: 'contents' }}><dt>{l}</dt><dd>{c.brief[k]}</dd></div>)}</dl></div>}
      {c.calendar.length > 0 && <details className="card" data-testid="campaign-calendar"><summary>Naptár ({c.calendar.length} tétel)</summary>
        <div className="stack small" style={{ gap: 4, marginTop: 8 }}>{c.calendar.map((it, i) => <div key={i}>{it.done ? '✓' : '○'} {it.day}. nap · {CH[it.channel] ?? it.channel} · {it.task}{it.owner ? ` · ${it.owner}` : ''}</div>)}</div></details>}
      {d.contents.map((x) => {
        const text = asText(x.channel, x.content);
        return (
          <section key={x.id} className="card stack" style={{ gap: 6 }} data-testid="campaign-content">
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}><b style={{ flex: 1 }}>{CH[x.channel]}</b><span className={`badge ${x.status === 'jovahagyva' ? 'b-ok' : 'b-info'}`}>{x.status === 'jovahagyva' ? 'Jóváhagyva' : 'Tervezet'}</span></div>
            <pre className="digest-pre" data-testid="content-preview">{text}</pre>
            <div className="row" style={{ gap: 6 }}>
              <button className="btn ghost small" onClick={() => navigator.clipboard?.writeText(text)}>Másolás</button>
              <a className="btn ghost small" download={`${c.name}-${x.channel}.txt`} href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}>Export (.txt)</a>
            </div>
          </section>
        );
      })}
    </div>
  );
}
