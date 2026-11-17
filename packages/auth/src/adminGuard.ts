export class AdminAuthError extends Error {
  readonly status: 401 | 403;

  constructor(status: 401 | 403, message: string) {
    super(message);
    this.name = 'AdminAuthError';
    this.status = status;
  }
}

export function assertAdminUser(
  user: { id: string; email: string; role: string; status: string } | null | undefined,
): asserts user is { id: string; email: string; role: 'admin'; status: 'active' } {
  if (!user) {
    throw new AdminAuthError(401, 'Authenticated user is not provisioned');
  }
  if (user.role !== 'admin') {
    throw new AdminAuthError(403, 'Administrator role is required');
  }
  if (user.status !== 'active') {
    throw new AdminAuthError(403, 'Administrator account is not active');
  }
}
