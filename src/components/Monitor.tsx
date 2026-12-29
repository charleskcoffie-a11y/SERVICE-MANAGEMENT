import React, { useEffect, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import App from '../App';
import { randomCode, type Org } from '../account';
import { APP_NAME } from '../brand';
import { db } from '../firebase';
import { inputClass, linkClass, Page, primaryClass, secondaryClass } from './ui';

const RETRY_MS = 60 * 1000;
// Shorter than the 15 minutes the database allows, so a code on screen always works.
const NEW_CODE_MS = 10 * 60 * 1000;

// The TV: shows a code until the operator connects it, then shows the timer.
export function Monitor({ orgId, onConnected, onExit }: { orgId: string | null; onConnected: (orgId: string) => void; onExit: () => void }) {
  return orgId ? <MonitorDisplay orgId={orgId} onExit={onExit} /> : <MonitorCode onConnected={onConnected} onExit={onExit} />;
}

function MonitorDisplay({ orgId, onExit }: { orgId: string; onExit: () => void }) {
  const [paused, setPaused] = useState(false);
  const [showExit, setShowExit] = useState(false);

  // Come back by itself once the license is renewed.
  useEffect(() => {
    if (!paused) return;
    const timer = setTimeout(() => setPaused(false), RETRY_MS);
    return () => clearTimeout(timer);
  }, [paused]);

  // Show the exit button only while someone is using the mouse or remote.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      setShowExit(true);
      clearTimeout(timer);
      timer = setTimeout(() => setShowExit(false), 5000);
    };
    window.addEventListener('pointermove', wake);
    window.addEventListener('keydown', wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('keydown', wake);
    };
  }, []);

  if (paused) {
    return (
      <Page forTV title="This monitor is paused">
        <p className="text-zinc-400 mb-6">Please ask the person who runs the timer to sign in and check the license.</p>
        <button className={secondaryClass} onClick={onExit}>Disconnect this screen</button>
      </Page>
    );
  }

  return (
    <>
      <App org={{ id: orgId, name: '' }} canEdit={false} isTVMode onAccessLost={() => setPaused(true)} />
      {showExit && (
        <button onClick={onExit} className="fixed bottom-6 right-6 z-50 bg-zinc-800 text-white px-4 py-2 rounded-full text-sm">
          Disconnect this screen
        </button>
      )}
    </>
  );
}

function MonitorCode({ onConnected, onExit }: { onConnected: (orgId: string) => void; onExit: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    let stopListening = () => {};
    setCode(null);
    setFailed(false);
    const newCode = randomCode(6);
    const ref = doc(db, 'monitor_codes', newCode);
    setDoc(ref, { createdAt: serverTimestamp(), orgId: null }).then(() => {
      if (stopped) return;
      setCode(newCode);
      stopListening = onSnapshot(ref, (snap) => {
        const orgId = snap.data()?.orgId;
        if (orgId) onConnected(orgId);
      }, () => setFailed(true));
    }, (reason) => {
      console.error('Could not get a monitor code:', reason);
      if (!stopped) setFailed(true);
    });
    const timer = setTimeout(() => setAttempt((n) => n + 1), NEW_CODE_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
      stopListening();
    };
  }, [attempt]);

  return (
    <Page forTV title="Connect this screen">
      <ol className="list-decimal pl-5 space-y-2 text-zinc-300 mb-8">
        <li>On your phone or computer, sign in to {APP_NAME}.</li>
        <li>Press Monitor.</li>
        <li>Type in this code:</li>
      </ol>
      <div aria-live="polite" className="text-center font-mono text-6xl font-black tracking-widest bg-white/5 border border-emerald-500/40 rounded-2xl py-8 mb-8">
        {failed ? <span className="text-lg tracking-normal font-sans font-semibold">Could not connect. Check the internet.</span> : code ?? '......'}
      </div>
      {failed && <button className={`${primaryClass} mb-6`} onClick={() => setAttempt((n) => n + 1)}>Try again</button>}
      <button className={linkClass} onClick={onExit}>Back</button>
    </Page>
  );
}

// The operator's side: type in the code shown on the TV.
export function ConnectMonitor({ org }: { org: Org }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const link = `${window.location.origin}${window.location.pathname}?mode=tv&org=${org.id}`;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await updateDoc(doc(db, 'monitor_codes', code.trim().toUpperCase()), { orgId: org.id });
      setMessage({ ok: true, text: 'Connected. The TV should show the timer now.' });
      setCode('');
    } catch (reason) {
      console.error('Could not connect the monitor:', reason);
      setMessage({ ok: false, text: 'That code did not work. Check the code on the TV and try again.' });
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setMessage({ ok: true, text: 'Link copied. Open it on the TV.' });
    } catch {
      setMessage({ ok: false, text: `Copy this link: ${link}` });
    }
  };

  return (
    <div className="space-y-4">
      <ol className="list-decimal pl-5 space-y-2 text-zinc-300">
        <li>On the TV, open <span className="font-semibold text-white break-all">{window.location.host}</span></li>
        <li>Choose "Use this screen as the TV monitor".</li>
        <li>Type the code from the TV here.</li>
      </ol>
      <form onSubmit={submit} className="space-y-3">
        <label className="block text-sm text-zinc-300">
          Code on the TV
          <input
            className={`${inputClass} mt-1 font-mono text-2xl tracking-widest uppercase text-center`}
            autoComplete="off"
            required
            pattern="\s*[A-Za-z2-9]{6}\s*"
            title="The 6 letters and numbers shown on the TV"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        <button className={primaryClass} disabled={busy}>{busy ? 'Connecting...' : 'Connect'}</button>
      </form>
      {message && <p role="status" className={`text-sm break-all ${message.ok ? 'text-emerald-400' : 'text-red-400'}`}>{message.text}</p>}
      <button className={linkClass} onClick={() => void copyLink()}>Or copy a link for the TV</button>
    </div>
  );
}
