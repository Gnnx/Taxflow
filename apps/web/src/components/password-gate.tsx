'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from '@/components/locale';
import { Button, Card, CardHeader, ErrorNote, Notice } from '@/components/ui';
import { api } from '@/lib/client';

/**
 * The first-sign-in gate.
 *
 * A corporate registered by a platform administrator is handed over with a
 * password somebody else chose (or that the platform generated). That credential
 * must not survive the owner's first session, so this form stands between signing
 * in and the workspace: the API refuses every other route until the password has
 * been replaced, and the app sends the person here.
 */
export function PasswordGate({ email, onDone }: { email: string; onDone?: () => void }) {
  const { locale } = useLocale();
  const sq = locale === 'sq';
  const router = useRouter();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tooShort = newPassword.length > 0 && newPassword.length < 12;
  const noDigit = newPassword.length > 0 && !/\d/.test(newPassword);
  const noLetter = newPassword.length > 0 && !/[A-Za-z]/.test(newPassword);
  const mismatch = repeat.length > 0 && repeat !== newPassword;
  const ready =
    currentPassword.length > 0 &&
    newPassword.length >= 12 &&
    /[A-Za-z]/.test(newPassword) &&
    /\d/.test(newPassword) &&
    repeat === newPassword &&
    newPassword !== currentPassword;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/v1/auth/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (onDone) onDone();
      else router.push('/app');
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not set the password');
    } finally {
      setBusy(false);
    }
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
        </Notice>

        {error ? <ErrorNote message={error} /> : null}

        <div className="grid gap-1">
          <label className="label" htmlFor="pw-current">
            {sq ? 'Fjalëkalimi aktual' : 'Current password'}
          </label>
          <input
            id="pw-current"
            className="input"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
        </div>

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
            <li className={newPassword && newPassword === currentPassword ? 'text-rose-700' : undefined}>
              {sq ? 'Ndryshe nga fjalëkalimi i vjetër' : 'Different from the one you were given'}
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

        <div className="flex items-center justify-between gap-2">
          <p className="text-2xs text-muted">
            {sq
              ? 'Sesionet e tjera të hapura me fjalëkalimin e vjetër mbyllen.'
              : 'Any other session opened with the old password is signed out.'}
          </p>
          <Button onClick={submit} disabled={!ready || busy}>
            {busy ? (sq ? 'Duke ruajtur…' : 'Saving…') : sq ? 'Ruaj dhe vazhdo' : 'Save and continue'}
          </Button>
        </div>
      </div>
    </Card>
  );
}
