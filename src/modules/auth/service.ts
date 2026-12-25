import { createHash, randomBytes, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { AppError, conflict } from '../../common/errors.ts';
import type { AuthUser } from '../../common/types.ts';
import type { AuthRepository } from './repository.ts';
import type { UserService } from '../users/service.ts';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

// Verified against when the email is unknown, so timing does not reveal which emails exist.
const DUMMY_HASH = argon2.hash('not-a-real-password');

export interface NewSession {
  token: string;
  user: AuthUser;
  expiresAt: number;
}

export interface AuthService {
  /** Creates the account and its first session in one atomic step. */
  register(input: { fullName: string; email: string; password: string }): Promise<NewSession>;
  /** An account that waits for approval: role "applicant" plus its application. */
  registerConsultant(input: {
    fullName: string;
    email: string;
    password: string;
    headline: string;
    bio: string;
  }): Promise<NewSession>;
  login(input: { email: string; password: string }): Promise<NewSession>;
  updateProfile(userId: string, fullName: string): Promise<void>;
  pruneExpiredSessions(): Promise<number>;
  logout(token: string): Promise<void>;
  resolveSession(token: string): Promise<{ user: AuthUser; hash: string } | null>;
  changePassword(user: AuthUser, keepHash: string, current: string, next: string): Promise<void>;
  revokeAllSessions(userId: string): Promise<void>;
}

export function createAuthService(
  auth: AuthRepository,
  users: UserService,
  opts: { sessionTtlMs: number },
): AuthService {
  const newToken = () => {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: hashToken(token), expiresAt: Date.now() + opts.sessionTtlMs };
  };

  async function issueSession(userId: string) {
    const { token, hash, expiresAt } = newToken();
    await auth.createSession(hash, userId, expiresAt);
    return { token, expiresAt };
  }

  async function createAccount(
    { fullName, email, password }: { fullName: string; email: string; password: string },
    application?: { headline: string; bio: string },
  ): Promise<NewSession> {
    if (await users.findByEmail(email)) {
      throw conflict('EMAIL_TAKEN', 'An account with this email already exists.');
    }
    const id = randomUUID();
    const passwordHash = await argon2.hash(password);
    const { token, hash, expiresAt } = newToken();
    try {
      // Everyone starts as a customer. Consultant and admin are granted later, never self-selected.
      // Account, role and first session are written in one atomic batch.
      await auth.createUser({
        id,
        email,
        passwordHash,
        fullName,
        role: application ? 'applicant' : 'customer',
        session: { hash, expiresAt },
        ...(application ? { application: { id: randomUUID(), ...application } } : {}),
      });
    } catch (err) {
      // Two simultaneous signups with one email: the UNIQUE constraint is the last line of defence.
      if (err instanceof Error && /UNIQUE/i.test(err.message)) {
        throw conflict('EMAIL_TAKEN', 'An account with this email already exists.');
      }
      throw err;
    }
    const created = await users.findById(id);
    if (!created) throw new AppError(500, 'INTERNAL_ERROR', 'Could not create account.');
    return { token, expiresAt, user: created.user };
  }

  return {
    register: (input) => createAccount(input),
    registerConsultant: ({ headline, bio, ...account }) =>
      createAccount(account, { headline, bio }),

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
      return { user: session.user, hash };
    },

    updateProfile: (userId, fullName) => users.updateName(userId, fullName),
    pruneExpiredSessions: () => auth.deleteExpiredSessions(),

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
