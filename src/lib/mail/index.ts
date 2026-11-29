import { DemoMailProvider } from './demo-provider';
import { GmailProvider } from './gmail-provider';
import type { MailProvider } from './types';

const g = globalThis as unknown as { __mailProvider?: MailProvider; __mailOverride?: MailProvider };

/** A konfigurált levelezőszolgáltató (MAIL_PROVIDER = demo | gmail). */
export function mailProvider(): MailProvider {
  if (g.__mailOverride) return g.__mailOverride;
  if (!g.__mailProvider) {
    const name = (process.env.MAIL_PROVIDER ?? 'demo').toLowerCase();
    g.__mailProvider = name === 'gmail' ? new GmailProvider() : new DemoMailProvider(process.env.DEMO_ACCOUNT ?? 'info@arctavia.games');
  }
  return g.__mailProvider;
}

/** Csak tesztekhez: szolgáltató felülírása. */
export function setMailProviderForTests(p: MailProvider | undefined) { g.__mailOverride = p; }
