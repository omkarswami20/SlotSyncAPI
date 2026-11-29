import { createHash, randomBytes, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { AppError, conflict } from '../../lib/errors.ts';
import type { AuthUser } from '../../lib/types.ts';
import type { AuthRepository } from './repository.ts';
import type { UserRepository } from '../users/repository.ts';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

// Verified against when the email is unknown, so timing does not reveal which emails exist.
const DUMMY_HASH = argon2.hash('not-a-real-password');

export interface AuthService {
  register(input: { fullName: string; email: string; password: string }): Promise<AuthUser>;
  login(input: {
    email: string;
    password: string;
  }): Promise<{ token: string; user: AuthUser; expiresAt: number }>;
  logout(token: string): Promise<void>;
  resolveSession(token: string): Promise<{ user: AuthUser; hash: string } | null>;
  changePassword(user: AuthUser, keepHash: string, current: string, next: string): Promise<void>;
  revokeAllSessions(userId: string): Promise<void>;
}

export function createAuthService(
  auth: AuthRepository,
  users: UserRepository,
  opts: { sessionTtlMs: number },
): AuthService {
  async function issueSession(userId: string) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + opts.sessionTtlMs;
    await auth.createSession(hashToken(token), userId, expiresAt);
    return { token, expiresAt };
  }

  return {
    async register({ fullName, email, password }) {
      if (await users.findByEmail(email)) {
        throw conflict('EMAIL_TAKEN', 'An account with this email already exists.');
      }
      const id = randomUUID();
      const passwordHash = await argon2.hash(password);
      try {
        // Everyone starts as a customer. Consultant and admin are granted later, never self-selected.
        await auth.createUser({ id, email, passwordHash, fullName, role: 'customer' });
      } catch (err) {
        // Two simultaneous signups with one email: the UNIQUE constraint is the last line of defence.
        if (err instanceof Error && /UNIQUE/i.test(err.message)) {
          throw conflict('EMAIL_TAKEN', 'An account with this email already exists.');
        }
        throw err;
      }
      const created = await users.findById(id);
      if (!created) throw new AppError(500, 'INTERNAL_ERROR', 'Could not create account.');
      return created.user;
    },

    async login({ email, password }) {
      const found = await users.findByEmail(email);
      const hash = found?.passwordHash ?? (await DUMMY_HASH);
      const ok = await argon2.verify(hash, password);
      if (!found || !ok) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
      }
      if (found.user.status === 'suspended') {
        throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account is suspended.');
      }
      const session = await issueSession(found.user.id); // new session id on every login
      return { ...session, user: found.user };
    },

    async logout(token) {
      await auth.deleteSession(hashToken(token));
    },

    async resolveSession(token) {
      const hash = hashToken(token);
      const session = await auth.findSession(hash);
      if (!session) return null;
      if (session.expiresAt < Date.now()) {
        await auth.deleteSession(hash);
        return null;
      }
      const found = await users.findById(session.userId);
      if (!found) return null;
      return { user: found.user, hash };
    },

    async changePassword(user, keepHash, current, next) {
      const found = await users.findById(user.id);
      if (!found || !(await argon2.verify(found.passwordHash, current))) {
        throw new AppError(400, 'WRONG_PASSWORD', 'Current password is incorrect.');
      }
      await users.updatePasswordHash(user.id, await argon2.hash(next));
      // Sign out every other device after a password change.
      await auth.deleteUserSessions(user.id, keepHash);
    },

    async revokeAllSessions(userId) {
      await auth.deleteUserSessions(userId);
    },
  };
}
