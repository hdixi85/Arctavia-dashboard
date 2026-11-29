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
});
export type Triage = z.infer<typeof TriageSchema>;

export type TriageInput = {
  subject: string;
  ourAddress: string;
  messages: { direction: 'in' | 'out'; from: string; fromName: string; sentAt: Date; bodyText: string; isAutomated: boolean; attachments: { name: string }[] }[];
  projects: { id: string; name: string; partner: string | null; keywords: string[]; partnerDomains: string[] }[];
  today: string; // YYYY-MM-DD (Budapest)
};

export interface AIProvider {
  readonly name: string;
  triage(input: TriageInput): Promise<Triage>;
}
