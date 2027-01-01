import { z } from 'zod';
import { timeZone } from '../../common/schemas.ts';
import { applicationSchema } from '../consultants/consultants.schemas.ts';

const email = z.string().trim().toLowerCase().email('Enter a valid email address.').max(254);

const fullName = z
  .string()
  .trim()
  .min(2, 'Enter your full name.')
  .max(80, 'Use at most 80 characters.');

const password = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password is too long.');

export const registerSchema = z.object({
  fullName,
  email,
  password,
  timezone: timeZone.optional().describe('For the times in messages to this person'),
});

export const registerConsultantSchema = registerSchema.extend(applicationSchema.shape);

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Enter your password.').max(128),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: password,
});

export const updateProfileSchema = z
  .object({ fullName, timezone: timeZone })
  .partial()
  .refine((change) => Object.keys(change).length > 0, 'Nothing to change.');

export type RegisterInput = z.output<typeof registerSchema>;
export type RegisterConsultantInput = z.output<typeof registerConsultantSchema>;
export type LoginInput = z.output<typeof loginSchema>;
export type ChangePasswordInput = z.output<typeof changePasswordSchema>;
export type UpdateProfileInput = z.output<typeof updateProfileSchema>;
