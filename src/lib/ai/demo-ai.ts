import { saysNoBuild } from '../build-detect';
import { domainMatches, normEmail } from '../email';
import { topicFromSubject } from '../topics-util';
import { type AIProvider, type FollowUp, type FollowUpInput, FollowUpSchema, type Track, type TrackInput, TrackSchema, type ThreadSummaryAI, type MeetingTime, type StoreVerdict, type SpamCheck, type EvaluationAI, CRITERIA, type Triage, type TriageInput, TriageSchema } from './types';

/**
 * Szabályalapú demó-AI. Determinisztikus, nem hív külső szolgáltatást.
 * Szabály (V1.8): határidőt, árat, feltételt vagy vállalást SOHA nem talál ki, és kitöltendő részt
 * ([dátum], [ide írd…]) sem hagy. Csak teljes, azonnal küldhető választ ír (pitch-anyagbekérés, visszaigazolás,
 * udvarias elutasítás); ahol érdemi válasz kellene, nem ír tervezetet – a szál „AI-feldolgozásra vár”.
 */

const HU_HINT = /[őűŐŰ]|\b(köszön|üdv|kérem|szeretn|tisztelt|projekt|játék)/i;
const AUTOMATED = /(no-?reply|newsletter|hirlevel|notifications?@|mailer-daemon|digest)/i;
const UNSUB = /(unsubscribe|leiratkoz)/i;
const URGENT = /(\basap\b|\burgent|sürgős|\bimmediately\b|azonnal|\btoday\b|\btomorrow\b|holnap|end of (the )?week|by (monday|tuesday|wednesday|thursday|friday)|a hét végéig)/iu;
const DEADLINE_WORDS = /\b(deadline|határidő|hatarido|by (monday|tuesday|wednesday|thursday|friday|end of (the )?week)|until|-ig)\b/i;
const ISO_DATE = /\b(20\d{2})[-.\/](\d{1,2})[-.\/](\d{1,2})\b/;
// Kockázati témák. A pénzügyi/vállalási jelzés csak akkor él, ha a mondat kérdés vagy kérés felénk
// (egy pitch-ben a „budget” említése önmagában nem vállalás).
const W = (x: string) => new RegExp(`(?<![\\p{L}])(${x})(?![\\p{L}])`, 'iu');
const RISK: [Triage['riskFlags'][number], RegExp, boolean][] = [
  ['szerzodes', W('contract|agreement|term sheet|szerződés\\p{L}*|terms and conditions|signature|aláír\\p{L}*'), false],
  ['jogi', W('legal|lawyer|attorney|nda|copyright|trademark|jogi|ügyvéd\\p{L}*|lawsuit'), false],
  ['penzugyi', W('invoice|payment|price|pricing|fee|fees|royalt\\p{L}*|revenue share|advance|minimum guarantee|eur|usd|huf|számla\\p{L}*|díj\\p{L}*|ár|árat|ára|fizet\\p{L}*|előleg'), true],
  ['vallalas', W('exclusive|exclusivity|exkluzív\\p{L}*|guarantee|commit\\p{L}*|confirm( that)? (you|we) (can|will)|can you confirm|can you promise|vállal\\p{L}*'), true],
];
const ASKING = /(\?|\b(confirm|agree|accept|can you|could you|would you|please|let us know)\b|kérjük|kérem|tudná|tudnátok|elfogad)/iu;
const PITCH = /(pitch|publishing|publisher|kiadó\p{L}*|would love to work with|looking for (a )?(publisher|partner|funding)|(?<!\p{L})our (new )?game|i am a (solo )?developer|we are a [\w\s-]{0,30}team|játékunk|fejlesztünk)/iu;
const LOW = /(free (steam )?keys?|giveaway|curator|complimentary|sponsor\p{L}*|marketing services?|\bseo\b|clipping|localization services?|influencer|press release distribution|nyereményjáték)/iu;

function detectLang(text: string): string { return HU_HINT.test(text) ? 'hu' : 'en'; }

// Általános feladónevek (pl. „Info”, „Support Team”) – ezekkel nem szólítunk meg senkit.
const GENERIC_NAME = /^(info|team|support|hello|hi|contact|press|pr|admin|office|studio|studios|games?|business|marketing|sales|no-?reply|noreply|mail|inbox|the|dev|devs|developer|publishing|partners?|hr|jobs|careers|ügyfélszolgálat|iroda|csapat)$/iu;

/** A megszólításhoz használható keresztnév; ha nem ismert (vagy csak e-mail-cím / általános név), üres. */
export function firstName(name: string): string {
  const n = name.trim().replace(/^["']|["']$/g, '').split(/\s+/)[0] ?? '';
  if (n.includes('@') || GENERIC_NAME.test(n)) return '';
  return /^\p{Lu}[\p{L}'-]{1,}$/u.test(n) ? n : '';
}

function parseIsoDate(text: string): string | null {
  const m = text.match(ISO_DATE);
  if (!m) return null;
  const d = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d)) ? d : null;
}

function daysBetween(a: string, b: string): number { return Math.round((Date.parse(b) - Date.parse(a)) / 864e5); }

function missingMaterials(text: string, lang: string): string[] {
  const t = text.toLowerCase();
  const need: [boolean, string, string][] = [
    [/(build|steam key|download link|\.zip|itch\.io|testflight|alpha channel|beta key|playable)/.test(t), 'a playable build as a Steam key or a Meta Quest build / key (a Windows download is not enough)', 'egy játszható build Steam-kulcsként vagy Meta Quest-buildként / -kulcsként (Windows-letöltés nem elég)'],
    [/(youtube|youtu\.be|vimeo|gameplay video|trailer|video)/.test(t), 'a gameplay video', 'egy játékmenet-videó'],
    [/(controls?|irányítás|input scheme|keybind)/.test(t), 'a short description of the controls', 'az irányítás rövid leírása'],
    [/(wishlist|budget|revenue|sales|units|költségvetés|eladás|team size|csapat)/.test(t), 'key business data (team size, budget needs, wishlists or sales so far)', 'a legfontosabb üzleti adatok (csapatméret, finanszírozási igény, wishlist vagy eddigi eladások)'],
  ];
  return need.filter(([has]) => !has).map(([, en, hu]) => (lang === 'hu' ? hu : en));
}

export class DemoAI implements AIProvider {
  readonly name = 'demo';

  async triage(input: TriageInput): Promise<Triage> {
    const inbound = [...input.messages].filter((m) => m.direction === 'in').sort((a, b) => +a.sentAt - +b.sentAt);
    const last = inbound[inbound.length - 1];
    const allText = input.subject + '\n' + (last?.bodyText ?? '');
    const lang = detectLang(allText);
    const hu = lang === 'hu';
    const weReplied = input.messages.some((m) => m.direction === 'out');

    // Projekt-társítás: partner domain = biztos; kulcsszó a tárgyban/szövegben = valószínű
    // Ingyenes levelező (gmail stb.) soha nem partner domain; az egyezés pontos vagy aldomain (domainMatches).
    const senderDomain = normEmail(last?.from ?? '').split('@')[1] ?? '';
    let projectMatch: Triage['projectMatch'] = null;
    for (const p of input.projects) {
      if (p.partnerDomains.some((d) => d && domainMatches(senderDomain, d))) { projectMatch = { projectId: p.id, confidence: 'biztos' }; break; }
    }
    if (!projectMatch) {
      for (const p of input.projects) {
        if (p.keywords.some((k) => k && allText.toLowerCase().includes(k.toLowerCase()))) { projectMatch = { projectId: p.id, confidence: 'valoszinu' }; break; }
      }
    }

    // Tájékoztató (hírlevél, automatikus értesítés)
    if (!last || last.isAutomated || AUTOMATED.test(last.from) || UNSUB.test(last.bodyText)) {
      return TriageSchema.parse({
        category: 'tajekoztato', priority: 'alacsony', priorityReason: 'Hírlevél vagy automatikus értesítés.', needsReply: false, lang,
        summary: 'Tájékoztató levél, nem igényel választ.', draftBody: '', riskFlags: [], riskNote: '', decisionDeadline: null,
        projectMatch, extracted: { request: '', deadline: '', nextDecision: '' },
      });
    }

    const sentences = allText.split(/(?<=[.?!])\s+|\n+/);
    const riskFlags = RISK.filter(([, re, needsAsk]) => sentences.some((x) => re.test(x) && (!needsAsk || ASKING.test(x)))).map(([f]) => f);
    const date = parseIsoDate(allText);
    const deadlineSoon = date ? daysBetween(input.today, date) <= 5 && daysBetween(input.today, date) >= -1 : false;
    const urgent = URGENT.test(allText) || deadlineSoon;
    const hasDeadline = !!date || DEADLINE_WORDS.test(allText);

    const isLow = LOW.test(allText);
    const isPitch = PITCH.test(allText) && !isLow;
    let priority: Triage['priority'] = 'fontos';
    let reason = '';
    const storeOrPlayable = isPitch && (/store\.steampowered\.com|meta\.com\/experiences|oculus\.com\/experiences|apps\.apple\.com|play\.google\.com|itch\.io|playstation\.com|xbox\.com|nintendo\.com/i.test(allText)
      || /playable (build|demo)|demo build|download (the )?build|build link|játszható/i.test(allText));
    if (urgent) { priority = 'surgos'; reason = date ? `Konkrét határidő: ${date}.` : 'Rövid határidős vagy sürgős kérés.'; }
    else if (storeOrPlayable) { priority = 'surgos'; reason = 'Pitch, amely már kint van storeban vagy játszható demóval jön.'; }
    else if (riskFlags.length) { priority = 'fontos'; reason = 'Szerződéses, pénzügyi vagy vállalást igénylő kérdés – döntés kell.'; }
    else if (projectMatch || weReplied) { priority = 'fontos'; reason = projectMatch ? 'Futó projekthez kapcsolódik.' : 'Folyamatban lévő beszélgetés, a partner választ vár.'; }
    else if (isLow) { priority = 'alacsony'; reason = 'Általános ajánlat, kulcs- vagy szponzorációs kérés.'; }
    else if (isPitch) { priority = 'fontos'; reason = 'Új játék- vagy kiadói megkeresés.'; }
    else { priority = 'alacsony'; reason = 'Nincs konkrét üzleti kérés vagy határidő.'; }
    if (urgent && projectMatch) reason += ' Futó projekthez kapcsolódik.';

    const name = firstName(last.fromName);
    const sig = hu ? 'Üdvözlettel,\nAz Arctavia csapat' : 'Best regards,\nThe Arctavia Team';
    // ismeretlen név: nem találunk ki megszólítást (V1.8 5.6.1)
    const greet = hu ? (name ? `Kedves ${name}!` : 'Kedves Partnerünk!') : (name ? `Hi ${name},` : 'Hi,');
    let body: string;
    let summary: string;
    let riskNote = '';

    if (riskFlags.length) {
      // Szerződéses / pénzügyi / vállalást igénylő téma: érdemi választ szabályból nem írunk (nincs látszatválasz,
      // nincs kitöltendő rész) – a tervezetet az AI készíti el, a szál addig „AI-feldolgozásra vár”.
      riskNote = 'A levél ' + riskFlags.map((f) => ({ jogi: 'jogi', penzugyi: 'pénzügyi', szerzodes: 'szerződéses', vallalas: 'vállalást igénylő', tisztazatlan: 'tisztázatlan' }[f])).join(', ') + ' kérdést tartalmaz – csak egyedi jóváhagyással küldhető.';
      body = '';
      summary = 'Érdemi (szerződéses / pénzügyi) válasz kell – a választervet az AI készíti el.';
    } else if (isPitch && !weReplied && saysNoBuild(last.bodyText)) {
      // Dani 2026-12-26: még nincs játszható build (ötlet-szakasz) – az anyagbekérő sablon itt hibás, a levelet értelmezni kell
      body = '';
      summary = 'A projekt még ötlet-szakaszban van – a választervet az AI írja meg a levél alapján.';
    } else if (isPitch && !weReplied) {
      // a hiányzó anyagokat a teljes szál bejövő leveleiből nézzük, nem csak az utolsóból
      const missing = missingMaterials(input.subject + '\n' + inbound.map((m) => m.bodyText).join('\n'), lang);
      if (missing.length) {
        body = hu
          ? `${greet}\n\nKöszönjük, hogy megkeresett minket a projekttel. Ahhoz, hogy érdemben értékelni tudjuk, kérnénk még:\n${missing.map((m) => '- ' + m).join('\n')}\n\nHa ezek megvannak, átnézzük és jelentkezünk.\n\n${sig}`
          : `${greet}\n\nThank you for reaching out about your project. To evaluate it properly, could you please also send:\n${missing.map((m) => '- ' + m).join('\n')}\n\nOnce we have these, we will review the project and get back to you.\n\n${sig}`;
        summary = `Megköszönjük és csak a hiányzó anyagokat kérjük be (${missing.length} tétel).`;
      } else {
        body = hu
          ? `${greet}\n\nKöszönjük az anyagokat. Átnézzük a projektet, és az értékelés után jelentkezünk.\n\n${sig}`
          : `${greet}\n\nThank you for sending the materials. We will review the project and get back to you after our evaluation.\n\n${sig}`;
        summary = 'Visszaigazoljuk az anyagok beérkezését, és jelezzük, hogy értékelés után jelentkezünk.';
      }
    } else if (isLow) {
      body = hu
        ? `${greet}\n\nKöszönjük a megkeresést. Jelenleg nem tudunk ebben részt venni, de ha a jövőben aktuális lesz, jelentkezünk.\n\n${sig}`
        : `${greet}\n\nThank you for reaching out. We are not able to take part in this at the moment, but we will get in touch if it becomes relevant.\n\n${sig}`;
      summary = 'Udvarias, rövid elutasítás.';
    } else {
      // Érdemi kérdés: általános nyugtázással nem tettetünk választ (V1.8 5.6.1) – az AI írja meg.
      body = '';
      summary = 'Érdemi válasz kell a levélre – a választervet az AI készíti el.';
    }

    const offer = /\b(locali[sz]ation|translation|voice[- ]?over|localisation|lokaliz|fordítás|marketing (services|agency)|user acquisition|influencer|PR agency|advertis|promotion|bundle|link[- ]?building|outsourc|porting services|QA services|our (services|agency|platform))\b/i.test(allText) && !PITCH.test(allText) && !urgent && !riskFlags.length;
    const request = (last.bodyText.split(/(?<=[.?!])\s+/).find((s) => /\?|please|could you|kérj|kérem|szeretn/i.test(s)) ?? '').slice(0, 280);
    // csak köszönő / visszaigazoló rövid levél, kérdés nélkül → nem igényel választ
    const lastText = last.bodyText.replace(/\s+/g, ' ').trim();
    const ack = lastText.length < 300 && !/\?/.test(lastText) && !riskFlags.length && !urgent
      && /^(hi|hello|hey|dear|kedves|szia)?[^a-z]*\w*[ ,!]*\s*(thanks|thank you|got it|sounds good|will do|perfect|great, thanks|köszi|köszönjük|köszönöm|rendben|szuper)\b/i.test(lastText);
    const noReply = offer || ack;
    return TriageSchema.parse({
      category: 'normal', priority, priorityReason: reason.trim(), needsReply: !noReply, lang,
      summary: offer ? 'Kéretlen ajánlat – nem igényel választ.' : ack ? 'Csak visszaigazolás – nem igényel választ.' : summary, draftBody: noReply ? '' : body,
      riskFlags, riskNote, decisionDeadline: date && hasDeadline ? date : null, projectMatch,
      extracted: { request, deadline: date ?? '', nextDecision: riskFlags.length ? 'Belső döntés a felvetett feltételekről.' : '' },
      // csak biztos (partner-domain) egyezésnél a projekt neve; kulcsszó-egyezésnél más játék nevét kapta a levelezés (Dani 2026-12-28)
      topic: (projectMatch?.confidence === 'biztos' ? input.projects.find((p) => p.id === projectMatch?.projectId)?.name : undefined) ?? topicFromSubject(input.subject, senderDomain.split('.')[0]),
      gist: (last.bodyText.replace(/\s+/g, ' ').split(/(?<=[.?!])\s+/).filter((x) => !/^(hi|hello|hey|dear|kedves|szia)\b/i.test(x)).slice(0, 2).join(' ')).slice(0, 300),
      isGamePitch: isPitch && !offer,
      keyPoints: last.bodyText.replace(/\s+/g, ' ').split(/(?<=[.?!])\s+/).filter((x) => x.length > 8 && !/^(hi|hello|hey|dear|kedves|szia|best|thanks|üdv|regards)\b/i.test(x)).slice(0, 2).map((x) => x.slice(0, 120)),
      noReplySuggested: offer, noReplyReason: offer ? 'Kéretlen szolgáltatási / promóciós ajánlat.' : '',
      ...(offer ? { priority: 'alacsony' as const, priorityReason: 'Kéretlen ajánlat (marketing, lokalizáció, promóció).' } : {}),
      // Kapcsolt projektnél: a partner írt → nálunk a labda; a kérés lehet a következő lépés. Csak javaslat.
      projectUpdate: input.linkedProject && (input.linkedProject.ball !== 'nalunk' || (request && request !== input.linkedProject.nextStep))
        ? { ball: input.linkedProject.ball !== 'nalunk' ? 'nalunk' : null, nextStep: request ? ('Válaszolni: ' + request).slice(0, 300) : null, nextStepOwner: null,
            nextStepDue: date && hasDeadline ? date : null, externalDecider: null, reason: 'A partner új levelet küldött; tőlünk vár választ.' }
        : null,
    });
  }

  async followUp(input: FollowUpInput): Promise<FollowUp> {
    const lastOut = [...input.messages].reverse().find((m) => m.direction === 'out');
    const lastIn = [...input.messages].reverse().find((m) => m.direction === 'in');
    const hu = detectLang(input.subject + '\n' + (lastOut?.bodyText ?? '') + '\n' + (lastIn?.bodyText ?? '')) === 'hu';
    const name = lastIn ? firstName(lastIn.fromName) : '';
    const subj = input.subject.replace(/^((re|fw|fwd)\s*:\s*)+/i, '');
    const body = hu
      ? `${name ? `Kedves ${name}!` : 'Kedves Partnerünk!'}\n\nSzeretnék visszatérni a(z) „${subj}” ügyben küldött legutóbbi levelünkre. Ha van már visszajelzésük, nagyon örülnénk neki; ha bármi kérdés felmerült, szívesen segítünk.\n\nÜdvözlettel,\nAz Arctavia csapat`
      : `${name ? `Hi ${name},` : 'Hi,'}\n\nI wanted to follow up on our last email about "${subj}". Any update on your side would be much appreciated, and if any questions came up, we are happy to help.\n\nBest regards,\nThe Arctavia Team`;
    return FollowUpSchema.parse({ lang: hu ? 'hu' : 'en', body, summary: `Udvarias utánkövetés: ${input.workdaysWaiting} munkanapja nem jött válasz.` });
  }

  /** Egyszerű, szó szerinti mondatkeresésen alapuló projektkövetés (demó): csak egyértelmű kifejezésekre lép. */
  async track(input: TrackInput): Promise<Track> {
    const last = input.messages[input.messages.length - 1];
    const sentence = (text: string, re: RegExp) => text.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).find((x) => re.test(x)) ?? '';
    const outs = input.messages.filter((m) => m.direction === 'out');
    const ins = input.messages.filter((m) => m.direction === 'in');
    const lastOut = outs[outs.length - 1]?.bodyText ?? '';
    const lastIn = ins[ins.length - 1]?.bodyText ?? '';
    const DECLINE = /(not a (good )?fit|we('| wi)ll pass|not interested|nem tudjuk vállalni|nem érdekel|nem illik)/i;
    const INTEREST = /(send (us |over )?(the |a )?(build|key|deck)|schedule a call|set up a call|happy to (chat|take a look|discuss)|would love to (see|discuss)|küldjétek|szívesen (megnéz|beszél))/i;
    const WITHDRAW = /(decided to go with|signed with another|no longer (looking|interested)|cancel(l)?ed the project|mással szerződtünk|nem folytatjuk)/i;
    const WORSE = /(lower (the )?(fee|rate|share)|reduce (the |your )?(fee|rate|share)|can only (offer|pay)|budget (was )?cut|exclusiv(e|ity)|unpaid)/i;
    const outQ = last.direction === 'out' ? sentence(lastOut, DECLINE) || sentence(lastOut, INTEREST) : '';
    const ourStance = last.direction === 'out' && DECLINE.test(outQ) ? 'elutasitjuk' : last.direction === 'out' && INTEREST.test(outQ) ? 'erdeklodunk' : 'semleges';
    const wq = last.direction === 'in' ? sentence(lastIn, WITHDRAW) : '';
    const dq = last.direction === 'in' ? sentence(lastIn, WORSE) : '';
    return TrackSchema.parse({
      ourStance, ourStanceQuote: ourStance === 'semleges' ? '' : outQ,
      partnerStance: wq ? 'lemondott' : 'semleges', partnerStanceQuote: wq,
      deal: dq ? 'romlik' : 'rendben', dealIssue: dq ? 'A partner a korábbinál kedvezőtlenebb feltételt kér.' : '', dealQuote: dq,
      question: dq ? 'Elfogadjuk az új feltételt, vagy tartjuk a korábbit?' : '',
      update: { ball: last.direction === 'out' ? 'naluk' : 'nalunk', nextStep: null, nextStepOwner: null, nextStepDue: null, externalDecider: null },
      info: { gameName: topicFromSubject(input.subject, ''), partner: '', genre: '', platforms: [], businessModel: null, description: '' },
      summary: last.direction === 'out' ? 'Válaszoltunk, a partneren a sor.' : 'A partner írt, nálunk a labda.',
    });
  }

  /** Demó-összefoglaló: az utolsó levelek első mondatai; nyitott kérdés = kérdőjeles mondat a legutóbbi bejövőből. */
  async summarize(_subject: string, messages: TriageInput['messages']): Promise<ThreadSummaryAI> {
    const first = (t: string) => t.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).filter((x) => x.length > 12 && !/^(hi|hello|hey|dear|kedves|szia|best|thanks|üdv)/i.test(x))[0] ?? '';
    const points = messages.slice(-4).map((m) => `${m.direction === 'out' ? 'Mi' : m.fromName || m.from}: ${first(m.bodyText)}`.slice(0, 280)).filter((x) => !x.endsWith(': '));
    const lastIn = [...messages].reverse().find((m) => m.direction === 'in');
    const open = lastIn ? lastIn.bodyText.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).filter((x) => x.includes('?')).slice(0, 2) : [];
    return { points, open, learn: [] };
  }
  async meetingTime(_today: string, messages: TriageInput['messages']): Promise<MeetingTime> {
    for (const m of [...messages].reverse()) {
      const t = m.bodyText.replace(/\s+/g, ' ');
      const d = /(\d{4}-\d{2}-\d{2})[^.?!]{0,20}?\b(\d{1,2}):(\d{2})/.exec(t);
      if (d) {
        const sentence = t.split(/(?<=[.!?])\s+/).find((x) => x.includes(d[1])) ?? '';
        return { date: d[1], time: `${d[2].padStart(2, '0')}:${d[3]}`, timeZone: /\bCET|CEST|Budapest\b/.test(t) ? 'Europe/Budapest' : null, durationMin: null, quote: sentence, agreed: false };
      }
    }
    return { date: null, time: null, timeZone: null, durationMin: null, quote: '', agreed: false };
  }
  async storeVerdict(context: string): Promise<StoreVerdict> {
    const pct = Number(/positivePct=(\d+(?:\.\d+)?)/.exec(context)?.[1] ?? NaN), total = Number(/reviews=(\d+)/.exec(context)?.[1] ?? NaN);
    if (Number.isFinite(pct) && Number.isFinite(total) && total >= 50 && pct >= 80) return { verdict: 'erdemes', reason: `A Steamen ${pct}% pozitív, ${total} értékeléssel.`, similar: [] };
    if (Number.isFinite(pct) && Number.isFinite(total) && total >= 50 && pct < 60) return { verdict: 'nem', reason: `A Steamen csak ${pct}% pozitív (${total} értékelés).`, similar: [] };
    return { verdict: 'bizonytalan', reason: 'Kevés az adat a döntéshez.', similar: [] };
  }
  /** Demó spam-ellenőrzés: játék-/üzleti kulcsszó és nincs adathalász-jel. */
  async spamCheck(items: { id: string; from: string; subject: string; body: string; attachments: string[] }[]): Promise<SpamCheck> {
    const PHISH = /(verify your (account|email)|password|log ?in to|suspended|unusual activity|wire transfer|gift card|crypto|bitcoin|\.(html?|zip|exe|js)\b)/i;
    const GAME = /\b(game|steam|quest|vr|publish|publisher|pitch|demo|build|trailer|wishlist|indie|studio)\b/i;
    return { items: items.map((i) => {
      const t = i.subject + ' ' + i.body + ' ' + i.attachments.join(' ');
      if (PHISH.test(t)) return { id: i.id, legit: false, reason: 'Adathalászatra utaló jelek.' };
      if (GAME.test(t)) return { id: i.id, legit: true, reason: 'Játékkal kapcsolatos, személyes megkeresésnek tűnik.' };
      return { id: i.id, legit: false, reason: 'Nem tűnik nekünk szóló üzleti levélnek.' };
    }) };
  }
  async overview(data: string): Promise<string> {
    const first = /^- (.+)$/m.exec(data)?.[1];
    return first ? `Elsőként ezzel érdemes foglalkozni: ${first.slice(0, 160)}.` : 'Ma nincs kiemelt teendő.';
  }
  /** Demó-értékelés: csak a store-adatból és a levél kulcsszavaiból, a többi „nincs adat”. */
  async evaluate(context: string): Promise<EvaluationAI> {
    const pct = Number(/positivePct=(\d+(?:\.\d+)?)/.exec(context)?.[1] ?? NaN), total = Number(/reviews=(\d+)/.exec(context)?.[1] ?? NaN);
    const name = /store=Steam; name=([^;\n]+)/.exec(context)?.[1]?.trim() || /Game \(from subject\/topic\): ([^\n]+)/.exec(context)?.[1]?.trim() || '';
    const hasBuild = /(build|demo|\.apk|playable)/i.test(context);
    const hasStore = Number.isFinite(total), hasRate = hasStore && Number.isFinite(pct);
    const wish = /wishlists?\s*:?\s*([\d][\d,. ]*\d)/i.exec(context)?.[1] ?? null;
    const sc = (k: string): { score: number | null; basis: 'teny' | 'allitas' | 'becsles' | 'nincs_adat'; note: string } => {
      // 0 értékelésnél nincs arány („n/a”): ez hiányzó adat, nem szám (2026-12-28: ebből NaN lett, és percenként elszállt a mentés)
      if (k === 'jatekosadatok' && hasRate) return { score: Math.round(Math.min(10, (pct / 10) * Math.min(1, total / 500))), basis: 'teny', note: `Steam: ${pct}% pozitív, ${total} értékelés.` };
      if (k === 'keszultseg') return hasStore ? { score: 8, basis: 'teny', note: 'Van Steam-oldala.' } : hasBuild ? { score: 6, basis: 'allitas', note: 'Játszható buildet említ.' } : { score: null, basis: 'nincs_adat', note: 'nincs adat' };
      if (k === 'finanszirozas') return /(funding|invest|befektet|budget need)/i.test(context) ? { score: 3, basis: 'allitas', note: 'Finanszírozást kér.' } : { score: 10, basis: 'allitas', note: 'Nem kér finanszírozást.' };
      if (k === 'illeszkedes') return { score: /\b(vr|quest)\b/i.test(context) ? 8 : 5, basis: 'becsles', note: 'Platform alapján.' };
      return { score: null, basis: 'nincs_adat', note: 'nincs adat' };
    };
    return {
      gameName: name, platforms: /\b(vr|quest)\b/i.test(context) ? ['VR'] : [], genre: '', description: 'Demó-értékelés (szabályalapú).',
      devStatus: hasStore ? 'Steamen kint' : hasBuild ? 'játszható build' : 'nincs adat', fundingNeed: /(funding|invest|budget need)/i.test(context) ? 'fundingot kér' : 'nem kér', releaseDate: '', pricing: '',
      criteria: CRITERIA.map((k) => ({ key: k, ...sc(k) })),
      metrics: [...(hasRate ? [{ label: 'Steam értékelés', value: `${pct}% · ${total}`, kind: 'teny' as const, source: 'steam' as const }] : []),
        ...(wish ? [{ label: 'Wishlist (a fejlesztő szerint)', value: wish, kind: 'allitas' as const, source: 'email' as const }] : [])],
      opportunity: hasBuild ? 'Kész build van.' : 'nincs adat', risk: 'nincs adat', nextStep: hasBuild ? 'Márk tesztelje a buildet.' : 'Kérjünk buildet és decket.', summary: 'Demó-értékelés.',
    };
  }
  /** Demó: játéknév a témából/tárgyból, adatok szabállyal (csak ami szó szerint a levélben van). */
  async gameExtract(context: string): Promise<import('./types').GameExtract> {
    const GENERIC = /^(new )?(game )?(publishing )?(pitch|intro|introduction|proposal|question)s?$/i;
    const subj = (/Subject: ([^\n]+)/.exec(context)?.[1] ?? '').replace(/^((re|fw|fwd)\s*:\s*)+/i, '');
    const parts = subj.split(/\s[–—-]\s|:\s*/).map((x) => x.replace(/\([^)]*\)/g, '').trim()).filter((x) => x && !GENERIC.test(x));
    const t0 = /Topic: ([^\n]+)/.exec(context)?.[1]?.trim() ?? '';
    const topic = GENERIC.test(t0) ? parts[0] ?? t0 : t0;
    // csak valódi játék-bemutatás (pitch, build, wishlist, store-oldal) – kulcskérés, kérdés, hírlevél nem
    const about = /(pitch|our (vr )?game|playable build|wishlists?|store\.steampowered\.com\/app|meta\.com\/experiences|we are (pitching|making)|i represent)/i.test(context)
      && !/(newsletter|unsubscribe|invoice|payout|free (steam )?keys?|giveaway|\[demó-teszt\])/i.test(context);
    const lines = context.split(/\n/).map((l) => l.trim()).filter(Boolean);
    const find = (re: RegExp) => lines.find((l) => re.test(l));
    const facts: import('./types').GameExtract['facts'] = [];
    const w = find(/wishlists?\s*:?\s*[\d]/i); if (w) facts.push({ field: 'wishlist', value: /([\d][\d,. ]*\d)/.exec(w.split(/wishlists?/i)[1] ?? '')?.[1] ?? '', quote: w });
    const f = find(/(budget|funding|need)[^\n]*?(\$|€|eur|usd)\s?[\d]|[\d][\d,.]*\s?(eur|usd|\$|€)/i); if (f) facts.push({ field: 'finanszirozasi_igeny', value: /((\$|€)\s?[\d][\d,.]*|[\d][\d,.]*\s?(EUR|USD|eur|usd))/.exec(f)?.[0] ?? '', quote: f });
    const t = find(/team (of|:)\s*\d|\d+-person team/i); if (t) facts.push({ field: 'csapatmeret', value: /(\d+)/.exec(t)?.[1] ?? '', quote: t });
    return {
      aboutGame: about && !!topic, gameName: about ? topic : '', aliases: [], developer: '',
      platforms: /\b(quest|vr)\b/i.test(context) ? ['VR'] : /\b(pc|steam)\b/i.test(context) ? ['PC'] : [], genre: '', releaseState: '',
      hasDemo: /(build|demo|\.apk|\.zip|steam key)/i.test(context), facts: facts.filter((x) => x.value),
    };
  }
  /** Demó-állapot: az utolsó levél iránya és kulcsszavak alapján, idézettel. */
  async gameStage(context: string): Promise<import('./types').GameStage> {
    const blocks = context.split('<email ').slice(1);
    const last = blocks[blocks.length - 1] ?? '';
    const ours = /direction="Arctavia"/.test(last);
    const body = last.replace(/^[^>]*>/, '').replace(/<\/email>[\s\S]*$/, '').trim();
    const sentence = body.split(/(?<=[.!?])\s+|\n/).map((x) => x.trim()).find((x) => x.length > 10) ?? body.slice(0, 120);
    if (/pass on this|not a fit|nem nekünk/i.test(context)) {
      const q = context.split(/(?<=[.!?])\s+|\n/).find((x) => /pass on this|not a fit|nem nekünk/i.test(x))?.trim() ?? sentence;
      return { stage: 'elutasitott', ball: 'nalunk', nextStep: '', reason: 'Elutasítottuk.', quote: q };
    }
    if (ours && /\b(build|demo|key)\b/i.test(last)) return { stage: 'demora_varunk', ball: 'naluk', nextStep: 'Várjuk a buildet.', reason: 'Buildet kértünk.', quote: sentence };
    if (ours) return { stage: 'infora_varunk', ball: 'naluk', nextStep: 'Várjuk a választ.', reason: 'Mi írtunk utoljára.', quote: sentence };
    return { stage: blocks.some((b) => /direction="Arctavia"/.test(b)) ? 'ertekeles_alatt' : 'uj_megkereses', ball: 'nalunk', nextStep: 'Válaszolni kell.', reason: 'Ők írtak utoljára.', quote: sentence };
  }
  /** Demó-megkeresés sablonból (a valódi AI egyedi szöveget ír). */
  async outreach(context: string): Promise<import('./types').OutreachAI> {
    const tpl = /<template>\n([\s\S]*?)\n<\/template>/.exec(context)?.[1];
    if (tpl) {   // sablon + AI: a demó a kitöltött sablont adja vissza, egy személyes mondattal
      const [first, ...rest] = tpl.split('\n');
      const video = /Example video title: ([^\n]*)/.exec(context)?.[1]?.trim() ?? '';
      const lines = rest.join('\n');
      return { subject: first.replace(/^Subject: /, ''), body: video && !video.startsWith('(none') ? lines.replace(/\n\n/, `\n\n(Personal note: we liked "${video}".)\n\n`) : lines };
    }
    const g = (k: string) => new RegExp(`${k}: ([^\\n]*)`).exec(context)?.[1]?.trim() ?? '';
    const game = g('Game'), creator = g('Creator'), video = g('Example video title'), goal = g('Goal'), embargo = g('Embargo'), sig = g('Signature');
    if (goal.includes('utankovetes')) return { subject: `Following up – ${game}`.slice(0, 80), body: `Hi ${creator},\n\nJust following up on my previous message about ${game}. If this isn't relevant right now, no problem – let us know and we won't keep following up.\n\n${sig}` };
    if (goal.includes('koszonet')) return { subject: `Thank you – ${game}`.slice(0, 80), body: `Hi ${creator},\n\nThank you for covering ${game} – we really appreciate it.\n\n${sig}` };
    const offer = goal.includes('fizetett') ? 'We would love to explore a paid collaboration – could you share your media kit and rates? Paid content would need to be clearly disclosed as sponsored on your platform.' : goal.includes('tesztkulcs') ? 'We would be happy to send you a test key.' : goal.includes('preview') ? 'We can share a preview build ahead of release.' : goal.includes('launch') ? 'We would love to have you cover the launch.' : goal.includes('embargo') ? 'We can share embargoed material with you ahead of the announcement.' : goal.includes('frissites') ? 'We have a new update for the game that may interest your audience.' : 'We wanted to introduce the game to you.';
    return { subject: `${game} – for ${creator}`.slice(0, 80), body: `Hi ${creator},\n\n${video && !video.startsWith('(none') ? `We enjoyed your video "${video}".\n\n` : ''}${game} is ${g('About') || 'a new game we work on'}. ${offer}${embargo ? `\n\nEmbargo: ${embargo}.` : ''}\n\n${sig}` };
  }
  /** Demó-kampánytartalom sablonból. */
  async campaignContent(context: string): Promise<import('./types').CampaignContentAI> {
    const g = (k: string) => new RegExp(`${k}: ([^\\n]*)`).exec(context)?.[1]?.trim() ?? '';
    const game = g('Game'), usp = g('USP') || g('About'), cta = g('CTA') || 'Wishlist now', link = g('Store link');
    return {
      discord: { title: `${game} playtest is open`, body: `${usp}\n${cta}${link ? ` – ${link}` : ''}`, feedbackQuestion: 'What should we improve first?' },
      reddit: ['r/indiegames', 'r/OculusQuest'].map((sr, i) => ({ subreddit: sr, title: i ? `We made ${game} for Quest – feedback welcome` : `${game}: ${usp}`, body: `${usp}\n\n(Disclosure: I am part of the team.)${link ? `\n${link}` : ''}` })),
      tiktok: { hookA: `POV: ${usp}`, hookB: `This is ${game} in 5 seconds`, onScreenText: game, caption: `${usp} #indiegame #gaming #${game.replace(/\W/g, '').toLowerCase()}`, cta },
      youtube: { shortTitle: `${game} – ${usp}`.slice(0, 90), shortDescription: `${cta}${link ? ` ${link}` : ''}`, trailerTitle: `${game} – Trailer`, trailerDescription: `${usp}\n${cta}${link ? `\n${link}` : ''}` },
      instagram: { reelCaption: `${usp}\n${cta}`, carousel: [`${game}`, usp, cta] },
    };
  }
  /** Demó „Van új?”: szabályalapú (a valódi az erősebb modellel fut). */
  async briefingItem(context: string): Promise<import('./types').BriefingItemAI> {
    const last = context.split('<email ').pop() ?? '';
    const body = last.replace(/^[^>]*>/, '').replace(/<\/email>[\s\S]*$/, '').trim();
    const pitch = /(pitch|wishlist|playable build|our (vr )?game)/i.test(context);
    const mails = context.split('THREAD TO ANSWER').pop() ?? context;
    const wl = /^.*wishlists?\s*:?\s*[\d][\d,. ]*.*$/im.exec(mails)?.[0]?.trim();
    const deckFund = /^.*(budget needed|raising|funding)[^\n]*\d[^\n]*$/im.exec(context.split('<deck').slice(1).join(''))?.[0]?.trim();
    const name = /Game: ([^\n]+)/.exec(context)?.[1] ?? 'the game';
    const first = (/from="[^"]*"/.exec(last)?.[0] ?? '').replace(/from="|@.*$|"/g, '');
    return {
      priority: pitch && /build|demo/i.test(context) ? 'magas' : 'kozepes', summary: `${name}: ${body.replace(/\s+/g, ' ').slice(0, 140)}`,
      suggestedAction: pitch ? 'Köszönjük meg, és kérjük be a hiányzó adatokat.' : 'Válaszoljunk röviden.', needsReply: !/no reply needed|nem kell válasz/i.test(body), waitingFor: '',
      reply: `Hi${first ? ' ' + first : ''},\n\nThank you for your message about ${name}. We are reviewing the details and will get back to you shortly.\n\nBest regards,\nThe Arctavia Team`,
      replyLang: 'en', isNewGame: pitch && !/direction="Arctavia"/.test(context),
      metrics: wl ? [{ label: 'Wishlist', value: /([\d][\d,. ]*\d)/.exec(wl.split(/wishlists?/i)[1] ?? '')?.[1] ?? '', quote: wl }] : [],
      warnings: deckFund ? [{ text: 'A deck finanszírozási igényt tartalmaz.', quote: deckFund }] : [],
    };
  }
}
