import { Inject, Injectable } from '@nestjs/common';
import type { Logger } from 'pino';
import { AppError } from '../../common/errors.ts';
import { ENV, type Env } from '../../config/env.ts';
import { LOGGER } from '../../logging/logger.ts';

const TIMEOUT_MS = 10_000;

/** Minimal client for any OpenAI-compatible chat API (Groq by default). Returns parsed JSON. */
@Injectable()
export class LlmClient {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  get available(): boolean {
    return Boolean(this.env.LLM_API_KEY && this.env.LLM_MODEL);
  }

  /** The reply is untrusted: the caller must validate it. */
  async completeJson(system: string, user: string): Promise<unknown> {
    const { LLM_API_KEY, LLM_BASE_URL, LLM_MODEL } = this.env;
    if (!LLM_API_KEY || !LLM_MODEL) {
      throw new AppError('AI_NOT_CONFIGURED', 'AI search is not set up on this server.');
    }
    try {
      const res = await fetch(`${LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${LLM_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: LLM_MODEL,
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
      this.logger.warn(
        { event: 'ai.failed', reason: err instanceof Error ? err.message : 'unknown' },
        'AI request failed',
      );
      throw new AppError(
        'AI_UNAVAILABLE',
        'The AI search is not available right now. Pick from the lists.',
      );
    }
  }
}
