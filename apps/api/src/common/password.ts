import { AppError } from './errors';

/**
 * Password policy, in one place.
 *
 * It applies to every password a human types — registering, setting a new one
 * after an administrator-provisioned account, and the password a platform
 * administrator supplies for someone else. A generated password is validated by
 * the same function, so the platform can never hand out a credential its own API
 * would reject.
 */
export const PASSWORD_MIN_LENGTH = 12;

export function passwordProblems(password: string): string[] {
  const problems: string[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) {
    problems.push(`The password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  }
  if (!/[A-Za-z]/.test(password)) problems.push('The password must contain a letter');
  if (!/\d/.test(password)) problems.push('The password must contain a number');
  return problems;
}

export function assertPasswordPolicy(password: string, messagePrefix = ''): void {
  const problems = passwordProblems(password);
  if (!problems.length) return;
  const single = problems.length === 1;
  throw AppError.unprocessable(
    'PASSWORD_WEAK',
    single ? `${messagePrefix}${problems[0]}` : `${messagePrefix}${problems.join('; ')}`,
  );
}
