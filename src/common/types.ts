export const ROLES = ['customer', 'applicant', 'consultant', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  status: 'active' | 'suspended';
  roles: Role[];
}
