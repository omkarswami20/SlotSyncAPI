import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createLimiters } from '../../src/common/rate-limiters.ts';

/** `?ok=1` stands for a correct password. The visitor's address comes from X-Forwarded-For. */
function loginApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.post('/login', ...createLimiters(true).login, (req, res) => {
    res.sendStatus(req.query.ok ? 200 : 401);
  });
  app.use(((_err, _req, res, _next) => {
    res.sendStatus(429);
  }) as express.ErrorRequestHandler);
  return (email = 'a@example.com', ip = '10.0.0.1', ok = false) =>
    request(app)
      .post(ok ? '/login?ok=1' : '/login')
      .set('X-Forwarded-For', ip)
      .send({ email });
}

describe('login rate limit', () => {
  it('does not count successful logins', async () => {
    const login = loginApp();
    for (let i = 0; i < 15; i++) await login(undefined, undefined, true).expect(200);
  });

  it('blocks an account after ten failed logins', async () => {
    const login = loginApp();
    for (let i = 0; i < 10; i++) await login().expect(401);
    const blocked = await login().expect(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // Once blocked, even a correct password waits, however the email is written.
    await login(' A@Example.com ', undefined, true).expect(429);
  });

  it('does not lock out other people behind the same address', async () => {
    const login = loginApp();
    for (let i = 0; i < 12; i++) await login('victim@example.com');
    await login('someone-else@example.com', undefined, true).expect(200);
  });

  it('stops guessing one account from many addresses', async () => {
    const login = loginApp();
    for (let i = 0; i < 50; i++) await login('target@example.com', `10.0.1.${i}`).expect(401);
    await login('target@example.com', '10.0.2.1').expect(429);
  });

  it('stops trying many accounts from one address', async () => {
    const login = loginApp();
    for (let i = 0; i < 100; i++) await login(`user${i}@example.com`).expect(401);
    await login('one-more@example.com').expect(429);
  });
});
