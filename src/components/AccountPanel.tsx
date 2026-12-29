import React, { useState } from 'react';
import { signOut } from 'firebase/auth';
import { activateLicense, formatDate, type Access, type License, type Org } from '../account';
import { auth } from '../firebase';
import { inputClass, primaryClass, secondaryClass } from './ui';

function describe(access: Access, license: License | null): string {
  if (access.kind === 'trial') {
    return access.allowed
      ? `Your free trial ends on ${formatDate(access.endsAt)}.`
      : `Your free trial ended on ${formatDate(access.endsAt)}.`;
  }
  if (access.allowed) return `Your ${license?.plan} license is paid until ${formatDate(access.endsAt)}.`;
  return license?.active ? `Your license ended on ${formatDate(access.endsAt)}.` : 'Your license has been turned off.';
}

export function AccountPanel({ org, license, access }: { org: Org; license: License | null; access: Access }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const problem = await activateLicense(org, key);
      if (problem) setError(problem);
      else setKey('');
    } catch (reason) {
      console.error('Could not use the license key:', reason);
      setError('Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="font-semibold">{org.name}</p>
        <p className="text-zinc-400 mt-1">{describe(access, license)}</p>
        {!access.allowed && (
          <p className="text-zinc-400 mt-3">Your programs and history are safe. Enter a license key to carry on, or contact Bright Steward Apps to buy or renew one.</p>
        )}
        {license && <p className="text-sm text-zinc-500 mt-3">License key: <span className="font-mono text-zinc-300">{license.key}</span></p>}
      </div>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm text-zinc-300">
          {license ? 'Change license key' : 'License key'}
          <input
            className={`${inputClass} mt-1 font-mono uppercase placeholder:text-zinc-600`}
            placeholder="BSA-XXXXX-XXXXX-XXXXX-XXXXX"
            autoComplete="off"
            required
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        <button className={primaryClass} disabled={busy}>{busy ? 'Checking...' : 'Use this key'}</button>
      </form>
      <button className={secondaryClass} onClick={() => void signOut(auth)}>Sign out</button>
    </div>
  );
}
