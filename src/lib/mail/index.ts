import { DemoMailProvider } from './demo-provider';
import { GmailProvider } from './gmail-provider';
import type { MailProvider } from './types';
import { emailStopped, SendStoppedError } from '../stops';

const g = globalThis as unknown as { __mailProvider?: MailProvider; __mailOverride?: MailProvider };
const guarded = new WeakMap<MailProvider, MailProvider>();

/**
 * Vészleállítás (20., STOP email send) az utolsó ponton: bármilyen levél küldése előtt ellenőrzi – válasz, megkeresés,
 * összefoglaló, továbbítás, meghívó egyaránt ezen megy át. Az olvasás (szinkron) nem érintett.
 */
function withStop(p: MailProvider): MailProvider {
  let w = guarded.get(p);
  if (!w) {
    w = new Proxy(p, {
      get(target, prop, recv) {
        if (prop === 'send') {
          return async (...args: Parameters<MailProvider['send']>) => {
            if (await emailStopped()) throw new SendStoppedError();
            return target.send(...args);
          };
        }
        const v = Reflect.get(target, prop, recv);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    guarded.set(p, w);
  }
  return w;
}

/** A konfigurált levelezőszolgáltató (MAIL_PROVIDER = demo | gmail). */
export function mailProvider(): MailProvider {
  if (g.__mailOverride) return withStop(g.__mailOverride);
  if (!g.__mailProvider) {
    const name = (process.env.MAIL_PROVIDER ?? 'demo').toLowerCase();
    g.__mailProvider = name === 'gmail' ? new GmailProvider() : new DemoMailProvider(process.env.DEMO_ACCOUNT ?? 'info@arctavia.games');
  }
  return withStop(g.__mailProvider);
}

/** Csak tesztekhez: szolgáltató felülírása. */
export function setMailProviderForTests(p: MailProvider | undefined) { g.__mailOverride = p; }
