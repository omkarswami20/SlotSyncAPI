import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createLimiters } from '../../src/common/middleware/rateLimit.ts';

function loginApp() {
  const app = express();
  app.get('/login', createLimiters(true).login, (req, res) => {
    res.sendStatus(req.query.ok ? 200 : 401);
  });
  return app;
}

describe('login rate limit', () => {
  it('does not count successful logins', async () => {
    const app = loginApp();
    for (let i = 0; i < 15; i++) await request(app).get('/login?ok=1').expect(200);
  });

  it('blocks after ten failed logins', async () => {
    const app = loginApp();
    for (let i = 0; i < 10; i++) await request(app).get('/login').expect(401);
    await request(app).get('/login').expect(429);
    // Once blocked, even a correct password waits.
    await request(app).get('/login?ok=1').expect(429);
  });
});
