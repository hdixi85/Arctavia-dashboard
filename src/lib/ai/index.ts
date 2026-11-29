import { DemoAI } from './demo-ai';
import type { AIProvider } from './types';

const g = globalThis as unknown as { __ai?: AIProvider };

/** AI_PROVIDER = demo | anthropic. Az Anthropic-adapter a 3. fázisban kerül bekötésre; addig a demó fut. */
export function aiProvider(): AIProvider {
  if (!g.__ai) g.__ai = new DemoAI();
  return g.__ai;
}

export function aiStatus(): { provider: string; detail: string } {
  const wanted = (process.env.AI_PROVIDER ?? 'demo').toLowerCase();
  if (wanted === 'anthropic') return { provider: 'demo', detail: 'Az Anthropic-adapter a 3. fázisban kerül bekötésre; most a szabályalapú demó-AI fut.' };
  return { provider: 'demo', detail: 'Szabályalapú demó-AI (nem hív külső szolgáltatást).' };
}
