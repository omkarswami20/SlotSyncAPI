import type { RequestHandler } from 'express';
import type { Metrics } from '../../metrics/metrics.ts';

/** Measures every answer. The route is its pattern, such as `/api/v1/bookings/:id/cancel`. */
export const requestMetrics =
  (metrics: Metrics): RequestHandler =>
  (req, res, next) => {
    const started = performance.now();
    res.on('finish', () => {
      // A live stream lasts as long as the page is open, which says nothing about speed.
      if (res.getHeader('content-type') === 'text/event-stream') return;
      const pattern = (req.route as { path?: unknown } | undefined)?.path;
      const route = typeof pattern === 'string' ? pattern : 'unmatched';
      const seconds = (performance.now() - started) / 1000;
      metrics.observeRequest({ method: req.method, route, status: res.statusCode }, seconds);
    });
    next();
  };
