import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { Permission, Role } from './permissions';

export const IS_PUBLIC = 'taxflow:isPublic';
export const REQUIRE_PERMISSION = 'taxflow:permission';

/** Marks a route as reachable without an access token. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Declares the permission required to reach a route. */
export const Require = (...permissions: Permission[]) => SetMetadata(REQUIRE_PERMISSION, permissions);

export interface Principal {
  userId: string;
  email: string;
  fullName: string;
  sessionId: string;
  /** Tenant the request operates on (validated against membership). */
  tenantId: string;
  tenantType: 'BUSINESS' | 'PERSONAL' | 'ACCOUNTING_FIRM' | 'INSTITUTION';
  tenantName: string;
  role: Role;
  permissions: Permission[];
  /** Present for institutional principals. */
  institutionId?: string;
  locale: 'sq' | 'en';
  isImpersonation: boolean;
  ip: string;
  userAgent: string;
  requestId: string;
}

export interface AuthenticatedRequest {
  principal?: Principal;
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  method: string;
  url: string;
  body: unknown;
}

export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Principal => {
    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!req.principal) throw new Error('Principal missing — guard not applied');
    return req.principal;
  },
);

export function hasPermission(principal: Principal, permission: Permission): boolean {
  return principal.permissions.includes(permission);
}

export function assertPermission(principal: Principal, permission: Permission): void {
  if (!hasPermission(principal, permission)) {
    const err = new Error(`Missing permission ${permission}`);
    (err as Error & { status?: number }).status = 403;
    throw err;
  }
}
