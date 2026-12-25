import type { Logger } from 'pino';
import type { Env } from '../config/env.ts';
import { AppError } from './errors.ts';

const TIMEOUT_MS = 10_000;

const unavailable = () =>
  new AppError(
    502,
    'AI_UNAVAILABLE',
    'The AI search is not available right now. Pick from the lists.',
  );

/** Minimal client for any OpenAI-compatible chat API (Groq by default). Returns parsed JSON. */
export function createLlm(
  env: Pick<Env, 'LLM_API_KEY' | 'LLM_BASE_URL' | 'LLM_MODEL'>,
  logger: Logger,
) {
  return {
    /** The reply is untrusted: the caller must validate it. */
    async completeJson(system: string, user: string): Promise<unknown> {
      if (!env.LLM_API_KEY || !env.LLM_MODEL) {
        throw new AppError(503, 'AI_NOT_CONFIGURED', 'AI search is not set up on this server.');
      }
      try {
        const res = await fetch(`${env.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${env.LLM_API_KEY}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            model: env.LLM_MODEL,
            temperature: 0,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: user },
            ],
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) {
          const failure = (await res.json().catch(() => null)) as {
            error?: { code?: string };
          } | null;
          const code = failure?.error?.code;
          // The model answered but not with JSON, usually a refusal. That is "no match", not an outage.
          if (res.status === 400 && code === 'json_validate_failed') return {};
          throw new Error(`LLM HTTP ${res.status} ${code ?? ''}`);
        }
        const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        return JSON.parse(body.choices?.[0]?.message?.content ?? '') as unknown;
      } catch (err) {
        // The reason only: never the key or the customer's text.
        logger.warn(
          { reason: err instanceof Error ? err.message : 'unknown' },
          'AI request failed',
        );
        throw unavailable();
      }
    },
  };
}
export type Llm = ReturnType<typeof createLlm>;
