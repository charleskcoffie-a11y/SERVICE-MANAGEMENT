import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { createOrg, TRIAL_DAYS } from '../account';
import { auth } from '../firebase';
import { inputClass, linkClass, Page, primaryClass, secondaryClass } from './ui';

const MESSAGES: Record<string, string> = {
  'auth/email-already-in-use': 'There is already an account with that email. Please sign in instead.',
  'auth/invalid-email': 'Please check the email address.',
  'auth/invalid-credential': 'That email or password is not right.',
  'auth/user-not-found': 'That email or password is not right.',
  'auth/wrong-password': 'That email or password is not right.',
  'auth/weak-password': 'Please choose a longer password.',
  'auth/too-many-requests': 'Too many tries. Please wait a few minutes and try again.',
  'auth/network-request-failed': 'No internet connection. Please try again.',
};

const explain = (error: unknown) =>
  MESSAGES[(error as { code?: string })?.code ?? ''] ?? 'Something went wrong. Please try again.';

type Step = 'choose' | 'signup' | 'signin' | 'reset';

export function Welcome({ onUseAsMonitor }: { onUseAsMonitor: () => void }) {
  const [step, setStep] = useState<Step>('choose');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);

  const go = (next: Step) => {
    setStep(next);
    setError(null);
    setResetSent(false);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (step === 'signup' && password.length < 8) {
      setError('Please use at least 8 characters for the password.');
      return;
    }
    setBusy(true);
    try {
      if (step === 'signup') {
        const { user } = await createUserWithEmailAndPassword(auth, email.trim(), password);
        void sendEmailVerification(user).catch((reason) => console.error('Verification email failed:', reason));
      } else if (step === 'signin') {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } else {
        await sendPasswordResetEmail(auth, email.trim());
        setResetSent(true);
      }
    } catch (reason) {
      setError(explain(reason));
    } finally {
      setBusy(false);
    }
  };

  if (step === 'choose') {
    return (
      <Page title="Keep every service on time">
        <p className="text-zinc-400 mb-8">Set up your program, run the timer, and show it on your TV.</p>
        <div className="space-y-3">
          <button className={primaryClass} onClick={() => go('signup')}>Start {TRIAL_DAYS}-day free trial</button>
          <button className={secondaryClass} onClick={() => go('signin')}>Sign in</button>
          <button className={secondaryClass} onClick={onUseAsMonitor}>Use this screen as the TV monitor</button>
        </div>
      </Page>
    );
  }

  const title = { signup: 'Create your account', signin: 'Sign in', reset: 'Reset your password' }[step];
  const action = { signup: 'Create account', signin: 'Sign in', reset: 'Email me a reset link' }[step];
  return (
    <Page title={title}>
      {step === 'signup' && <p className="text-zinc-400 mb-6">This login is for the person who runs the timer. No card needed.</p>}
      <form onSubmit={submit} className="space-y-4 mt-6">
        <label className="block text-sm text-zinc-300">
          Email
          <input className={`${inputClass} mt-1`} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {step !== 'reset' && (
          <label className="block text-sm text-zinc-300">
            Password
            <input
              className={`${inputClass} mt-1`}
              type="password"
              autoComplete={step === 'signup' ? 'new-password' : 'current-password'}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        )}
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        {resetSent && <p role="status" className="text-sm text-emerald-400">If that email has an account, a reset link is on its way.</p>}
        <button className={primaryClass} disabled={busy}>{busy ? 'Please wait...' : action}</button>
      </form>
      <div className="flex justify-between mt-6">
        <button className={linkClass} onClick={() => go('choose')}>Back</button>
        {step === 'signin' && <button className={linkClass} onClick={() => go('reset')}>Forgot password?</button>}
        {step === 'signup' && <button className={linkClass} onClick={() => go('signin')}>I have an account</button>}
      </div>
    </Page>
  );
}

export function NameOrganization({ user }: { user: User }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await createOrg(user, name);
    } catch (reason) {
      console.error('Could not create the organization:', reason);
      setError('Something went wrong. Please try again.');
      setBusy(false);
    }
  };

  return (
    <Page title="Name your organization">
      <p className="text-zinc-400 mb-6">Your {TRIAL_DAYS}-day free trial starts when you press the button.</p>
      <form onSubmit={submit} className="space-y-4">
        <label className="block text-sm text-zinc-300">
          Church or business name
          <input className={`${inputClass} mt-1`} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        <button className={primaryClass} disabled={busy}>{busy ? 'Please wait...' : 'Start free trial'}</button>
      </form>
      <button className={`${linkClass} mt-6`} onClick={() => void signOut(auth)}>Sign out</button>
    </Page>
  );
}
