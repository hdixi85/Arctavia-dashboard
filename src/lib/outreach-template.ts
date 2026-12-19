import { GoalEnum } from './outreach-goals';
import { z } from 'zod';

/**
 * Levélsablon – tiszta függvények (nincs I/O). A sablonban {mező} jelölők vannak; a rendszer az adatokból tölti ki őket.
 * Ha egy mezőhöz nincs adat, NEM találgatunk: a helyére jól látható [[HIÁNYZIK: …]] jelölés kerül, és amíg benne van,
 * a megkeresés nem hagyható jóvá.
 */
export const TEMPLATE_FIELDS = {
  nev: 'Creator neve',
  csatorna: 'Csatorna neve',
  peldavideo: 'Példavideó címe',
  peldavideo_link: 'Példavideó linkje',
  jatek: 'Játék',
  store_link: 'Store link',
  alairas: 'Aláírás',
  embargo: 'Embargó időpontja',
} as const;
export type TemplateField = keyof typeof TEMPLATE_FIELDS;
export const MISSING_PREFIX = '[[HIÁNYZIK: ';
const PLACEHOLDER = /\{([a-z_]+)\}/gi;

export type Rendered = { text: string; missing: TemplateField[]; unknown: string[] };

export function renderTemplate(tpl: string, data: Partial<Record<TemplateField, string | null | undefined>>): Rendered {
  const missing = new Set<TemplateField>(), unknown = new Set<string>();
  const text = tpl.replace(PLACEHOLDER, (all, key: string) => {
    const k = key.toLowerCase();
    if (!(k in TEMPLATE_FIELDS)) { unknown.add(all); return all; }
    const v = data[k as TemplateField];
    if (v === null || v === undefined || !String(v).trim()) { missing.add(k as TemplateField); return `${MISSING_PREFIX}${TEMPLATE_FIELDS[k as TemplateField]}]]`; }
    return String(v).trim();
  });
  return { text, missing: [...missing], unknown: [...unknown] };
}

/** Az embargó időpontja levélbe (angolul, UTC-ben, hogy a címzett időzónájától függetlenül egyértelmű legyen). */
export function embargoText(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) + ' UTC';
}

export const hasMissing = (s: string) => s.includes(MISSING_PREFIX);

/** A sablonban használt mezők (a szerkesztő előnézetéhez). */
export function fieldsUsed(tpl: string): string[] {
  return [...new Set([...tpl.matchAll(PLACEHOLDER)].map((m) => m[1].toLowerCase()))];
}

export const TemplateInput = z.object({ name: z.string().min(1).max(120), goal: GoalEnum.nullable().optional(),
  language: z.string().max(10).optional(), subject: z.string().max(200), body: z.string().min(1).max(5000) });
