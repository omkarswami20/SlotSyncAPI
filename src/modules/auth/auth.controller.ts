import { Body, Controller, Get, HttpCode, Inject, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiNoContentResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { CookieOptions, Request, Response } from 'express';
import { CurrentSessionHash, CurrentUser } from '../../common/decorators/current-user.decorator.ts';
import { Public } from '../../common/decorators/public.decorator.ts';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.ts';
import { RequirePermission } from '../../common/decorators/require-permission.decorator.ts';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.ts';
import type { AuthUser } from '../../common/types.ts';
import { ENV, type Env } from '../../config/env.ts';
import { ApiErrors, ApiJson, ApiZodBody } from '../../openapi/decorators.ts';
import {
  changePasswordSchema,
  loginSchema,
  registerConsultantSchema,
  registerSchema,
  updateProfileSchema,
  type ChangePasswordInput,
  type LoginInput,
  type RegisterConsultantInput,
  type RegisterInput,
  type UpdateProfileInput,
} from './auth.schemas.ts';
import { AuthService, type NewSession } from './auth.service.ts';
import { SESSION_COOKIE, sessionCookieOptions } from './session-cookie.ts';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  private readonly cookieOptions: CookieOptions;

  constructor(
    private readonly auth: AuthService,
    @Inject(ENV) env: Env,
  ) {
    this.cookieOptions = sessionCookieOptions(env);
  }

  @Post('register')
  @Public()
  @RateLimit('register')
  @ApiOperation({
    summary: 'Create an account',
    description:
      'Creates a `customer` and logs them in (sets the session cookie). The role cannot be chosen here. Rate limited.',
  })
  @ApiZodBody(registerSchema, {
    fullName: 'Asha Rao',
    email: 'asha@example.com',
    password: 'Sup3r-Secret-Pass!',
  })
  @ApiJson(201, 'UserEnvelope', 'Account created and logged in (sets the session cookie)')
  @ApiErrors(400, 409, 429)
  async register(
    @Body(new ZodValidationPipe(registerSchema)) input: RegisterInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.signIn(res, await this.auth.register(input));
  }

  @Post('register-consultant')
  @Public()
  @RateLimit('register')
  @ApiOperation({
    summary: 'Register as a consultant (needs admin approval)',
    description:
      'Creates an account with the role `applicant` and a pending application, and signs it in. An applicant can only see their own account and application. When an admin approves, the role becomes `consultant`, which manages services, hours and bookings but cannot book.',
  })
  @ApiZodBody(registerConsultantSchema, {
    fullName: 'Meera Shah',
    email: 'meera@example.com',
    password: 'a-long-password',
    headline: 'Physiotherapist',
    bio: 'Eight years of treating back, neck and joint pain.',
  })
  @ApiJson(201, 'UserEnvelope', 'Account created and logged in (sets the session cookie)')
  @ApiErrors(400, 409, 429)
  async registerConsultant(
    @Body(new ZodValidationPipe(registerConsultantSchema)) input: RegisterConsultantInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.signIn(res, await this.auth.registerConsultant(input));
  }

  @Post('login')
  @HttpCode(200)
  @Public()
  @RateLimit('login')
  @ApiOperation({
    summary: 'Log in',
    description:
      'Starts a new session. Wrong email and wrong password give the same generic error. Suspended accounts get 403. Rate limited.',
  })
  @ApiZodBody(loginSchema, { email: 'asha@example.com', password: 'Sup3r-Secret-Pass!' })
  @ApiJson(200, 'UserEnvelope', 'Logged in (sets the session cookie)')
  @ApiErrors(400, 401, 403, 429)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) input: LoginInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.signIn(res, await this.auth.login(input));
  }

  @Post('logout')
  @HttpCode(204)
  @Public()
  @ApiOperation({
    summary: 'Log out',
    description: 'Deletes the current session and clears the cookie. Always succeeds.',
  })
  @ApiNoContentResponse({ description: 'Logged out' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const token = req.cookies[SESSION_COOKIE] as string | undefined;
    if (token) await this.auth.logout(token);
    res.clearCookie(SESSION_COOKIE, { ...this.cookieOptions, maxAge: undefined });
  }

  @Get('me')
  @RequirePermission('me:read')
  @ApiOperation({ summary: 'Current user' })
  @ApiJson(200, 'UserEnvelope', 'The logged-in user and their roles')
  me(@CurrentUser() user: AuthUser) {
    return { user };
  }

  @Patch('me')
  @RequirePermission('me:update')
  @ApiOperation({ summary: 'Change my name, my time zone, or both' })
  @ApiZodBody(updateProfileSchema, { fullName: 'Asha R. Rao', timezone: 'Asia/Kolkata' })
  @ApiJson(200, 'UserEnvelope', 'Updated user')
  @ApiErrors(400)
  async updateMe(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(updateProfileSchema)) change: UpdateProfileInput,
  ) {
    await this.auth.updateProfile(user.id, change);
    return { user: { ...user, ...change } };
  }

  @Post('change-password')
  @HttpCode(204)
  @RequirePermission('password:change')
  @ApiOperation({
    summary: 'Change my password',
    description: 'Signs out all other devices; the current session stays logged in.',
  })
  @ApiZodBody(changePasswordSchema, {
    currentPassword: 'Sup3r-Secret-Pass!',
    newPassword: 'An0ther-Strong-One!',
  })
  @ApiNoContentResponse({ description: 'Password changed' })
  @ApiErrors(400)
  async changePassword(
    @CurrentUser() user: AuthUser,
    @CurrentSessionHash() sessionHash: string,
    @Body(new ZodValidationPipe(changePasswordSchema)) input: ChangePasswordInput,
  ): Promise<void> {
    await this.auth.changePassword(user, sessionHash, input.currentPassword, input.newPassword);
  }

  private signIn(res: Response, { token, user }: NewSession) {
    res.cookie(SESSION_COOKIE, token, this.cookieOptions);
    return { user };
  }
}
