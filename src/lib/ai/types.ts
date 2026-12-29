import { z } from 'zod';

/** Az AI csak strukturált, validált javaslatot ad. Címzettet, küldést, jóváhagyást nem módosíthat. */
export const TriageSchema = z.object({
  category: z.enum(['normal', 'tajekoztato']),
  priority: z.enum(['surgos', 'fontos', 'alacsony']),
  priorityReason: z.string().max(240),
  needsReply: z.boolean(),
  lang: z.string().min(2).max(5),
  summary: z.string().max(400),            // 1–2 mondat, magyarul: mit válaszolnánk
  draftBody: z.string().max(8000),
  riskFlags: z.array(z.enum(['jogi', 'penzugyi', 'szerzodes', 'vallalas', 'tisztazatlan'])).max(5),
  riskNote: z.string().max(300),
  decisionDeadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  projectMatch: z.object({ projectId: z.string().uuid(), confidence: z.enum(['biztos', 'valoszinu']) }).nullable(),
  extracted: z.object({ request: z.string().max(300), deadline: z.string().max(120), nextDecision: z.string().max(200) }),
  // Javaslat: ne válaszoljunk (kéretlen marketing/lokalizációs/promóciós ajánlat) – csak felajánljuk, a felhasználó dönt
  topic: z.string().max(80).default(''),          // a játék vagy a cég neve, amihez a levél tartozik
  gist: z.string().max(400).default(''),           // 1–2 mondat magyarul: mit írnak / mit kérnek
  keyPoints: z.array(z.string().max(160)).max(2).default([]),
  isGamePitch: z.boolean().default(false),          // fejlesztő/stúdió új játékot ajánl nekünk (publishing / marketing / együttműködés)   // 1–2 fontos pont a kártyára (magyarul, tömören)
  noReplySuggested: z.boolean().default(false),
  noReplyReason: z.string().max(200).default(''),
  // Csak javaslat egy MÁR kapcsolt projekthez; a felhasználó fogadja el vagy veti el. Más mezőt nem érinthet.
  projectUpdate: z.object({
    ball: z.enum(['nalunk', 'naluk', 'kulso']).nullable(),
    nextStep: z.string().max(300).nullable(),
    nextStepOwner: z.string().max(120).nullable(),
    nextStepDue: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
    externalDecider: z.string().max(120).nullable(),
    reason: z.string().max(300),
  }).nullable().default(null),
});
export type Triage = z.infer<typeof TriageSchema>;

export type TriageInput = {
  subject: string;
  ourAddress: string;
  messages: { direction: 'in' | 'out'; from: string; fromName: string; sentAt: Date; bodyText: string; isAutomated: boolean; attachments: { name: string }[] }[];
  projects: { id: string; name: string; partner: string | null; keywords: string[]; partnerDomains: string[] }[];
  today: string; // YYYY-MM-DD (Budapest)
  linkedProject?: { id: string; name: string; ball: 'nalunk' | 'naluk' | 'kulso'; nextStep: string; nextStepOwner: string; nextStepDue: string | null; externalDecider: string } | null;
  companyRules?: string[];   // 5.2: aktív közös válaszszabályok (API módban a promptba kerül)
};

export const FollowUpSchema = z.object({ lang: z.string().min(2).max(5), body: z.string().min(1).max(4000), summary: z.string().max(300) });
export type FollowUp = z.infer<typeof FollowUpSchema>;
export type FollowUpInput = Omit<TriageInput, 'projects' | 'linkedProject'> & { workdaysWaiting: number };

export interface AIProvider {
  readonly name: string;
  triage(input: TriageInput): Promise<Triage>;
  followUp(input: FollowUpInput): Promise<FollowUp>;
}

/**
 * Projektkövetés egy szál legújabb levele alapján (bejövő ÉS a mi válaszunk után is).
 * Státuszváltás és „romló deal” csak szó szerinti idézettel – az idézetet a szerver ellenőrzi a levelekben.
 */
const nul = <T extends z.ZodTypeAny>(t: T) => t.nullable();
export const TrackSchema = z.object({
  ourStance: z.enum(['erdeklodunk', 'elutasitjuk', 'semleges']),
  ourStanceQuote: z.string().max(400),
  partnerStance: z.enum(['aktiv', 'lemondott', 'semleges']),
  partnerStanceQuote: z.string().max(400),
  deal: z.enum(['rendben', 'romlik', 'helyreallt']),
  dealIssue: z.string().max(300),
  dealQuote: z.string().max(400),
  question: z.string().max(300),
  update: z.object({
    ball: nul(z.enum(['nalunk', 'naluk', 'kulso'])), nextStep: nul(z.string().max(300)), nextStepOwner: nul(z.string().max(120)),
    nextStepDue: nul(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)), externalDecider: nul(z.string().max(120)),
  }),
  info: z.object({
    gameName: z.string().max(120), partner: z.string().max(120), genre: z.string().max(120), platforms: z.array(z.string().max(40)).max(8),
    businessModel: nul(z.enum(['premium', 'f2p'])), description: z.string().max(600),
  }),
  summary: z.string().max(300),
});
export type Track = z.infer<typeof TrackSchema>;
export type TrackInput = {
  today: string; subject: string;
  messages: TriageInput['messages'];
  project: { name: string; kind: 'futo' | 'asztalon'; ball: string; nextStep: string; nextStepOwner: string; nextStepDue: string | null; externalDecider: string; dealHealth: string; dealIssue: string } | null;
};

/** Szál-összefoglaló (magyarul): lényeg, nyitott kérdések, mit jó lenne megtudni. */
export const ThreadSummarySchema = z.object({
  points: z.array(z.string().max(300)).max(6), open: z.array(z.string().max(300)).max(3), learn: z.array(z.string().max(300)).max(3),
});
export type ThreadSummaryAI = z.infer<typeof ThreadSummarySchema>;

/** Meeting-időpont a levelezésből – csak ha szó szerint szerepel (idézettel). */
export const MeetingTimeSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), time: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  timeZone: z.string().max(60).nullable(), durationMin: z.number().int().min(10).max(240).nullable(), quote: z.string().max(400), agreed: z.boolean(),
});
export type MeetingTime = z.infer<typeof MeetingTimeSchema>;

/** Store-link alapján: érdemes-e megnéznünk (csak javaslat). */
export const StoreVerdictSchema = z.object({
  verdict: z.enum(['erdemes', 'nem', 'bizonytalan']), reason: z.string().max(400), similar: z.array(z.object({ name: z.string().max(120), outcome: z.string().max(40) })).max(3),
});
export type StoreVerdict = z.infer<typeof StoreVerdictSchema>;

/** Spam-ellenőrzés: valószínűleg valódi, nekünk szóló üzleti levél-e (nem spam, nem adathalászat). */
export const SpamCheckSchema = z.object({ items: z.array(z.object({ id: z.string(), legit: z.boolean(), reason: z.string().max(300) })) });
export type SpamCheck = z.infer<typeof SpamCheckSchema>;

/** Üzleti értékelés – a pontszámot NEM az AI adja: a szerver számolja a szempontokból, súlyozva (a finanszírozás csak tájékoztató). */
export const CRITERIA = ['jatekelmeny', 'piac', 'keszultseg', 'csapat', 'finanszirozas', 'bevetel', 'marketing', 'jatekosadatok', 'adaptacio', 'illeszkedes', 'kockazat'] as const;
export const BASIS = ['teny', 'allitas', 'becsles', 'nincs_adat'] as const;
export const EvaluationSchema = z.object({
  gameName: z.string().max(120), platforms: z.array(z.string().max(40)).max(8), genre: z.string().max(120),
  description: z.string().max(600), devStatus: z.string().max(200), fundingNeed: z.string().max(200),
  releaseDate: z.string().max(80), pricing: z.string().max(80),
  criteria: z.array(z.object({ key: z.enum(CRITERIA), score: z.number().int().min(0).max(10).nullable(), note: z.string().max(300), basis: z.enum(BASIS) })).max(11),
  metrics: z.array(z.object({ label: z.string().max(60), value: z.string().max(80), kind: z.enum(['teny', 'allitas', 'becsles']), source: z.enum(['steam', 'quest', 'email', 'ai']) })).max(8),
  opportunity: z.string().max(300), risk: z.string().max(300), nextStep: z.string().max(200), summary: z.string().max(300),
});
export type EvaluationAI = z.infer<typeof EvaluationSchema>;

/** Játékadatbázis: melyik játékról szól a levelezés, és milyen adatokat írt a fejlesztő (szó szerinti idézettel). */
export const FACT_FIELDS = ['finanszirozasi_igeny', 'uzleti_ajanlat', 'megjelenes', 'fejlesztesi_allapot', 'csapatmeret', 'wishlist', 'eladas', 'ar', 'jatekosadat', 'motor', 'egyeb'] as const;
export const GameExtractSchema = z.object({
  aboutGame: z.boolean(), gameName: z.string().max(120), aliases: z.array(z.string().max(120)).max(5), developer: z.string().max(120),
  platforms: z.array(z.string().max(40)).max(8), genre: z.string().max(120), releaseState: z.string().max(80), hasDemo: z.boolean(),
  facts: z.array(z.object({ field: z.enum(FACT_FIELDS), value: z.string().max(200), quote: z.string().max(400) })).max(12),
});
export type GameExtract = z.infer<typeof GameExtractSchema>;
export const GAME_STAGES_AI = ['uj_megkereses', 'infora_varunk', 'demora_varunk', 'belso_tesztre_var', 'mark_visszajelzesre_var', 'ertekeles_alatt',
  'finanszirozasi_targyalas', 'szerzodeses_targyalas', 'aktiv_egyuttmukodes', 'elutasitott', 'felfuggesztett', 'lezart'] as const;
export const GameStageSchema = z.object({
  stage: z.enum(GAME_STAGES_AI), ball: z.enum(['nalunk', 'naluk', 'kulso']), nextStep: z.string().max(200), reason: z.string().max(300), quote: z.string().max(400),
});
export type GameStage = z.infer<typeof GameStageSchema>;

/** Creator-megkeresés: egyedi tárgy és rövid levél, valódi csatornapéldára hivatkozva – árígéret nélkül. */
export const OutreachSchema = z.object({ subject: z.string().max(140), body: z.string().max(2500) });
export type OutreachAI = z.infer<typeof OutreachSchema>;
/** Kampánytartalom az öt csatornára (tervezet – publikálás csak jóváhagyás és támogatott integráció után). */
export const CampaignContentSchema = z.object({
  discord: z.object({ title: z.string().max(120), body: z.string().max(1800), feedbackQuestion: z.string().max(200) }),
  reddit: z.array(z.object({ subreddit: z.string().max(60), title: z.string().max(300), body: z.string().max(3000) })).max(4),
  tiktok: z.object({ hookA: z.string().max(150), hookB: z.string().max(150), onScreenText: z.string().max(200), caption: z.string().max(300), cta: z.string().max(120) }),
  youtube: z.object({ shortTitle: z.string().max(100), shortDescription: z.string().max(1000), trailerTitle: z.string().max(100), trailerDescription: z.string().max(3000) }),
  instagram: z.object({ reelCaption: z.string().max(1500), carousel: z.array(z.string().max(300)).max(8) }),
});
export type CampaignContentAI = z.infer<typeof CampaignContentSchema>;

/** „Van új?” összefoglaló egy levélszálra, a játék teljes előzményével (erősebb modell). */
export const BRIEF_PRIORITY = ['nagyon_magas', 'magas', 'kozepes', 'alacsony'] as const;
export const BriefingItemSchema = z.object({
  priority: z.enum(BRIEF_PRIORITY), summary: z.string().max(500), suggestedAction: z.string().max(400), needsReply: z.boolean(), waitingFor: z.string().max(200),
  reply: z.string().max(5000), replyLang: z.string().max(5), isNewGame: z.boolean(),
  /** 1–2 magyar mondat arról, mit írunk MI a reply-ban (nem a bejövő levélről) – Dani 2026-12-29 */
  replySummary: z.string().max(300).optional(),
  metrics: z.array(z.object({ label: z.string().max(60), value: z.string().max(80), quote: z.string().max(400) })).max(6),
  warnings: z.array(z.object({ text: z.string().max(300), quote: z.string().max(400) })).max(4),
});
export type BriefingItemAI = z.infer<typeof BriefingItemSchema>;
