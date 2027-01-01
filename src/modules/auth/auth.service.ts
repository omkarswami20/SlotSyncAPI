import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { AppError, conflict } from '../../common/errors.ts';
import type { AuthUser } from '../../common/types.ts';
import { ENV, type Env } from '../../config/env.ts';
import { AppEvents } from '../../events/app-events.ts';
import type { ApplicationInput } from '../consultants/consultants.schemas.ts';
import { UsersService } from '../users/users.service.ts';
import { AuthRepository } from './auth.repository.ts';
import type {
  LoginInput,
  RegisterConsultantInput,
  RegisterInput,
  UpdateProfileInput,
} from './auth.schemas.ts';
import { sessionTtlMs } from './session-cookie.ts';

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

// Verified against when the email is unknown, so timing does not reveal which emails exist.
const DUMMY_HASH = argon2.hash('not-a-real-password');

export interface NewSession {
  token: string;
  user: AuthUser;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly sessions: AuthRepository,
    private readonly users: UsersService,
    private readonly events: AppEvents,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Creates a customer account and its first session in one atomic step. */
  register(input: RegisterInput): Promise<NewSession> {
    return this.createAccount(input);
  }

  /** An account that waits for approval: role "applicant" plus its application. */
  registerConsultant({ headline, bio, ...account }: RegisterConsultantInput): Promise<NewSession> {
    return this.createAccount(account, { headline, bio });
  }

  async login({ email, password }: LoginInput): Promise<NewSession> {
    const found = await this.users.findByEmail(email);
    const passwordHash = found?.passwordHash ?? (await DUMMY_HASH);
    const ok = await argon2.verify(passwordHash, password);
    if (!found || !ok) {
      throw new AppError('INVALID_CREDENTIALS', 'Email or password is incorrect.');
    }
    if (found.user.status === 'suspended') {
      throw new AppError('ACCOUNT_SUSPENDED', 'This account is suspended.');
    }
    const { token, hash, expiresAt } = this.newToken(); // new session id on every login
    await this.sessions.createSession(hash, found.user.id, expiresAt);
    return { token, user: found.user };
  }

  async logout(token: string): Promise<void> {
    const userId = await this.sessions.deleteSession(hashToken(token));
    if (userId) this.events.publish({ name: 'sessions', userIds: [userId] });
  }

  async resolveSession(token: string): Promise<{ user: AuthUser; hash: string } | null> {
    const hash = hashToken(token);
    const session = await this.sessions.findSession(hash);
    if (!session) return null;
    if (session.expiresAt < Date.now()) {
      await this.sessions.deleteSession(hash);
      return null;
    }
    return { user: session.user, hash };
  }

  updateProfile(userId: string, change: UpdateProfileInput): Promise<void> {
    return this.users.updateProfile(userId, change);
  }

  async changePassword(
    user: AuthUser,
    keepHash: string,
    current: string,
    next: string,
  ): Promise<void> {
    const found = await this.users.findById(user.id);
    if (!found || !(await argon2.verify(found.passwordHash, current))) {
      throw new AppError('WRONG_PASSWORD', 'Current password is incorrect.');
    }
    await this.users.updatePasswordHash(user.id, await argon2.hash(next));
    // Sign out every other device after a password change.
    await this.sessions.deleteUserSessions(user.id, keepHash);
    this.events.publish({ name: 'sessions', userIds: [user.id] });
  }

  /** For connections that stay open longer than one request. */
  async activeSessions(hashes: string[]): Promise<Set<string>> {
    return new Set(await this.sessions.findActive(hashes));
  }

  pruneExpiredSessions(): Promise<number> {
    return this.sessions.deleteExpiredSessions();
  }

  private newToken() {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: hashToken(token), expiresAt: Date.now() + sessionTtlMs(this.env) };
  }

  private async createAccount(
    { fullName, email, password, timezone }: RegisterInput,
    application?: ApplicationInput,
  ): Promise<NewSession> {
    if (await this.users.findByEmail(email)) {
      throw conflict('EMAIL_TAKEN', 'An account with this email already exists.');
    }
    const id = randomUUID();
    const passwordHash = await argon2.hash(password);
    const { token, hash, expiresAt } = this.newToken();
    try {
      // The role is never self-selected: consultant and admin are granted later.
      // Account, role and first session are written in one atomic batch.
      await this.sessions.createUser({
        id,
        email,
        passwordHash,
        fullName,
        timezone: timezone ?? null,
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
    const created = await this.users.findById(id);
    if (!created) throw new AppError('INTERNAL_ERROR', 'Could not create account.');
    return { token, user: created.user };
  }
}
