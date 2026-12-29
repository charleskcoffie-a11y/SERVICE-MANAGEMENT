import React, { useEffect, useState } from 'react';
import { signOut } from 'firebase/auth';
import { collection, doc, onSnapshot, orderBy, query, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { addPeriod, formatDate, getAccess, newLicenseKey, type License, type Org, type Plan } from '../account';
import { auth, db } from '../firebase';
import { inputClass, linkClass, primaryClass } from './ui';

const smallButton = 'bg-white/5 hover:bg-white/10 px-3 py-2 rounded-lg text-sm font-semibold transition-colors';

// For Bright Steward Apps only: see who signed up, and make and renew license keys.
export function OwnerPage({ now }: { now: number }) {
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [licenses, setLicenses] = useState<License[]>([]);
  const [plan, setPlan] = useState<Plan>('monthly');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const fail = (reason: unknown) => {
      console.error('Owner page could not load:', reason);
      setMessage('Could not load the list. Please refresh the page.');
    };
    // "estimate" fills in the time on a record that is still being saved.
    const stopOrgs = onSnapshot(query(collection(db, 'orgs'), orderBy('createdAt', 'desc')), (snap) =>
      setOrgs(snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) }) as Org)), fail);
    const stopLicenses = onSnapshot(query(collection(db, 'licenses'), orderBy('createdAt', 'desc')), (snap) =>
      setLicenses(snap.docs.map((d) => ({ key: d.id, ...d.data({ serverTimestamps: 'estimate' }) }) as License)), fail);
    return () => { stopOrgs(); stopLicenses(); };
  }, []);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setMessage(null);
    try {
      await work();
      setMessage(done);
    } catch (reason) {
      console.error('Owner page change failed:', reason);
      setMessage('That did not save. Please try again.');
    }
  };

  const create = (event: React.FormEvent) => {
    event.preventDefault();
    const key = newLicenseKey();
    void run(async () => {
      await setDoc(doc(db, 'licenses', key), {
        plan,
        note: note.trim(),
        createdAt: serverTimestamp(),
        paidUntil: Timestamp.fromDate(addPeriod(new Date(), plan)),
        orgId: null,
        active: true,
      });
      setNote('');
    }, `New key: ${key}`);
  };

  const renew = (license: License) => {
    const from = new Date(Math.max(Date.now(), license.paidUntil.toMillis()));
    const paidUntil = addPeriod(from, license.plan);
    void run(() => updateDoc(doc(db, 'licenses', license.key), { paidUntil: Timestamp.fromDate(paidUntil) }), `Renewed until ${formatDate(paidUntil)}.`);
  };

  const orgName = (id: string | null) => (id ? orgs.find((org) => org.id === id)?.name ?? 'Unknown' : 'Not used yet');

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 font-sans p-6">
      <div className="max-w-4xl mx-auto space-y-10">
        <header className="flex items-center justify-between">
          <h1 className="text-3xl font-black tracking-tight">Owner page</h1>
          <button className={linkClass} onClick={() => void signOut(auth)}>Sign out</button>
        </header>
        {message && <p role="status" className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-4 py-3 break-words">{message}</p>}

        <section>
          <h2 className="text-xl font-bold mb-4">Make a license key</h2>
          <form onSubmit={create} className="grid sm:grid-cols-[10rem_1fr_10rem] gap-3">
            <select aria-label="Plan" className={inputClass} value={plan} onChange={(e) => setPlan(e.target.value as Plan)}>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
            <input aria-label="Note" className={inputClass} placeholder="Who is it for?" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            <button className={primaryClass}>Make key</button>
          </form>
        </section>

        <section>
          <h2 className="text-xl font-bold mb-4">License keys ({licenses.length})</h2>
          <ul className="space-y-3">
            {licenses.map((license) => {
              const ended = license.paidUntil.toMillis() <= now;
              return (
                <li key={license.key} className="bg-zinc-900 border border-white/5 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="font-mono break-all">{license.key}</p>
                    <p className="text-sm text-zinc-400 mt-1">
                      {orgName(license.orgId)}{license.note && ` · ${license.note}`} · {license.plan}
                    </p>
                    <p className={`text-sm mt-1 ${!license.active || ended ? 'text-red-400' : 'text-emerald-400'}`}>
                      {!license.active ? 'Turned off' : `${ended ? 'Ended' : 'Paid until'} ${formatDate(license.paidUntil.toDate())}`}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button className={smallButton} onClick={() => renew(license)}>Add 1 {license.plan === 'yearly' ? 'year' : 'month'}</button>
                    <button
                      className={smallButton}
                      onClick={() => void run(() => updateDoc(doc(db, 'licenses', license.key), { active: !license.active }), license.active ? 'Key turned off.' : 'Key turned on.')}
                    >
                      {license.active ? 'Turn off' : 'Turn on'}
                    </button>
                  </div>
                </li>
              );
            })}
            {licenses.length === 0 && <li className="text-zinc-500">No keys yet.</li>}
          </ul>
        </section>

        <section>
          <h2 className="text-xl font-bold mb-4">Organizations ({orgs.length})</h2>
          <ul className="space-y-3">
            {orgs.map((org) => {
              const access = getAccess(org, licenses.find((license) => license.key === org.licenseKey) ?? null, now);
              return (
                <li key={org.id} className="bg-zinc-900 border border-white/5 rounded-2xl p-4">
                  <p className="font-semibold">{org.name}</p>
                  <p className="text-sm text-zinc-400 break-all">{org.ownerEmail}</p>
                  <p className={`text-sm mt-1 ${access.allowed ? 'text-emerald-400' : 'text-red-400'}`}>
                    {access.kind === 'trial' ? 'Free trial' : 'License'}: {access.allowed ? `until ${formatDate(access.endsAt)}` : 'ended'}
                  </p>
                </li>
              );
            })}
            {orgs.length === 0 && <li className="text-zinc-500">Nobody has signed up yet.</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
