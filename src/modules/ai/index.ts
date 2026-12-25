import { createLlm } from '../../common/llm.ts';
import type { AppModule } from '../../core/plugin.ts';
import { createAiRouter } from './routes.ts';
import { createAiService } from './service.ts';

/** Natural-language search over the catalog. Optional: without LLM settings it answers 503. */
export const aiModule: AppModule = {
  name: 'ai',
  path: '/ai',
  setup(ctx) {
    const ai = createAiService({
      llm: createLlm(ctx.env, ctx.logger),
      services: ctx.use('services'),
    });
    return createAiRouter({ ai, requireAuth: ctx.use('requireAuth'), limiter: ctx.limiters.ai });
  },
};
