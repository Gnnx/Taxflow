'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from '@/components/locale';
import { Button, Card, CardHeader, ErrorNote, Notice } from '@/components/ui';
import { ApiError, api } from '@/lib/client';

/**
 * The first-sign-in gate.
 *
 * A corporate registered by a platform administrator is handed over with a
 * password somebody else chose (or that the platform generated). That credential
 * must not survive the owner's first session, so this form stands between signing
 * in and the workspace: the API refuses every other route until the password has
 * been replaced, and the app sends the person here.
 *
 * The temporary password is deliberately not asked for again. Signing in already
 * proved the owner had it, so the only thing this screen needs is the new one —
 * and the API ignores a current password if a stale client still sends one.
 */
export function PasswordGate({ email, onDone }: { email: string; onDone?: () => void }) {
  const { locale } = useLocale();
  const sq = locale === 'sq';
  const router = useRouter();

  const [newPassword, setNewPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tooShort = newPassword.length > 0 && newPassword.length < 12;
  const noDigit = newPassword.length > 0 && !/\d/.test(newPassword);
  const noLetter = newPassword.length > 0 && !/[A-Za-z]/.test(newPassword);
  const mismatch = repeat.length > 0 && repeat !== newPassword;
  const ready =
    newPassword.length >= 12 &&
    /[A-Za-z]/.test(newPassword) &&
    /\d/.test(newPassword) &&
    repeat === newPassword;

  /**
   * The API answers with a problem code; this screen is the first thing a new
   * corporate owner ever sees, so it speaks their language rather than passing an
   * English server message through to an Albanian session.
   */
  const explain = (cause: unknown): string => {
    if (!(cause instanceof ApiError)) return sq ? 'Fjalëkalimi nuk u ruajt. Provo përsëri.' : 'The password was not saved. Try again.';
    switch (cause.code) {
      case 'PASSWORD_WEAK':
        return sq
          ? 'Fjalëkalimi është i dobët: të paktën 12 shkronja, me shkronjë dhe numër.'
          : 'That password is too weak: at least 12 characters, with a letter and a number.';
      case 'PASSWORD_UNCHANGED':
        return sq
          ? 'Zgjidh një fjalëkalim të ndryshëm nga ai i përkohshëm.'
          : 'Choose a password that differs from the temporary one.';
      case 'PASSWORD_REQUIRED':
      case 'PASSWORD_INVALID':
        return sq
          ? 'Fjalëkalimi nuk u pranua. Provo përsëri ose hyr sërish.'
          : 'That password was not accepted. Try again, or sign in again.';
      case 'USER_NOT_FOUND':
      case 'UNAUTHENTICATED':
      case 'SESSION_INVALID':
        return sq ? 'Sesioni skadoi. Hyr sërish.' : 'The session expired. Sign in again.';
      default:
        return cause.message;
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      // Only the new password: the temporary one was already proved at sign-in.
      await api('/v1/auth/password', {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      if (onDone) onDone();
      else router.push('/app');
      router.refresh();
    } catch (cause) {
      setError(explain(cause));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Somebody handed the wrong credentials (or the wrong person was handed this
   * one). Without a way out the gate would hold them there until they invented a
   * password for an account that is not theirs.
   */
  const switchAccount = async () => {
    setBusy(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      /* the redirect below is what matters */
    }
    window.location.href = '/login';
  };

  return (
    <Card className="mx-auto max-w-lg">
      <CardHeader
        title={sq ? 'Vendos fjalëkalimin tënd' : 'Set your own password'}
        subtitle={sq ? 'Hapi i parë, para se të hysh në korporatë' : 'The first step, before you enter the corporate'}
      />
      <div className="grid gap-3 px-4 pb-4">
        <Notice tone="warn">
          <p className="text-xs">
            {sq
              ? `Llogaria ${email} u krijua nga administratori i platformës dhe fjalëkalimi që të dha është vetëm i përkohshëm. Zgjidh një fjalëkalim tëndin për të vazhduar — deri atëherë asnjë faqe tjetër nuk hapet.`
              : `The account ${email} was created by the platform administrator, so the password you were given is temporary. Choose your own password to continue — until then no other page opens.`}
          </p>
          <p className="mt-1 text-2xs">
            {sq
              ? 'Fjalëkalimi i përkohshëm nuk kërkohet përsëri: hyrja tashmë vërtetoi se e ke.'
              : 'The temporary password is not asked for again — signing in already proved you had it.'}
          </p>
        </Notice>

        {error ? <ErrorNote message={error} /> : null}

        <div className="grid gap-1">
          <label className="label" htmlFor="pw-new">
            {sq ? 'Fjalëkalimi i re' : 'New password'}
          </label>
          <input
            id="pw-new"
            className="input"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
          />
          <ul className="mt-1 grid gap-0.5 text-2xs text-muted">
            <li className={tooShort ? 'text-rose-700' : undefined}>
              {sq ? 'Të paktën 12 shkronja' : 'At least 12 characters'}
            </li>
            <li className={noLetter ? 'text-rose-700' : undefined}>
              {sq ? 'Të përmbajë shkronjë' : 'Contains a letter'}
            </li>
            <li className={noDigit ? 'text-rose-700' : undefined}>
              {sq ? 'Të përmbajë numër' : 'Contains a number'}
            </li>
          </ul>
        </div>

        <div className="grid gap-1">
          <label className="label" htmlFor="pw-repeat">
            {sq ? 'Përsërit fjalëkalimin' : 'Repeat the new password'}
          </label>
          <input
            id="pw-repeat"
            className="input"
            type="password"
            autoComplete="new-password"
            value={repeat}
            onChange={(event) => setRepeat(event.target.value)}
          />
          {mismatch ? (
            <p className="text-2xs text-rose-700">{sq ? 'Fjalëkalimet nuk përputhen' : 'The passwords do not match'}</p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid gap-1">
            <p className="text-2xs text-muted">
              {sq
                ? 'Sesionet e tjera të hapura me fjalëkalimin e vjetër mbyllen.'
                : 'Any other session opened with the old password is signed out.'}
            </p>
            <button type="button" className="justify-self-start text-2xs underline text-muted" onClick={switchAccount} disabled={busy}>
              {sq ? 'Nuk je ti? Hyr me llogari tjetër' : 'Not you? Sign in with another account'}
            </button>
          </div>
          <Button onClick={submit} disabled={!ready || busy}>
            {busy ? (sq ? 'Duke ruajtur…' : 'Saving…') : sq ? 'Ruaj dhe vazhdo' : 'Save and continue'}
          </Button>
        </div>
      </div>
    </Card>
  );
}
