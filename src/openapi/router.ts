import { Router } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { buildOpenApiSpec } from './openapi.ts';

/**
 * Swagger UI at /docs and the raw OpenAPI document at /openapi.json.
 * Swagger UI needs inline scripts and styles, so this router uses its own relaxed
 * Content-Security-Policy; the rest of the API keeps the strict one.
 */
export function createDocsRouter(): Router {
  const router = Router();
  const spec = buildOpenApiSpec();

  router.use(['/docs', '/openapi.json'], helmet({ contentSecurityPolicy: false }));
  router.get('/openapi.json', (_req, res) => {
    res.json(spec);
  });
  router.use(
    '/docs',
    swaggerUi.serve,
    swaggerUi.setup(spec, {
      customSiteTitle: 'SlotSync API docs',
      swaggerOptions: { persistAuthorization: true, tryItOutEnabled: true },
    }),
  );
  return router;
}
