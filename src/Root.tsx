import { useEffect, useState } from 'react';
import { signOut } from 'firebase/auth';
import { Tv, User as UserIcon } from 'lucide-react';
import App from './App';
import { getAccess, useAccount } from './account';
import { AccountPanel } from './components/AccountPanel';
import { ConnectMonitor, Monitor } from './components/Monitor';
import { OwnerPage } from './components/OwnerPage';
import { Dialog, Page, primaryClass, secondaryClass } from './components/ui';
import { NameOrganization, Welcome } from './components/Welcome';
import { auth, isConfigured } from './firebase';

// Remembers that this device is a TV monitor, so it goes straight to the timer when it restarts.
const MONITOR_KEY = 'service-timer-monitor';

function readMonitor(): { orgId: string | null } | null {
  const params = new URLSearchParams(window.location.search);
  if (params.get('mode') === 'tv') return { orgId: params.get('org') || localStorage.getItem(MONITOR_KEY) };
  const saved = localStorage.getItem(MONITOR_KEY);
  return saved ? { orgId: saved } : null;
}

export default function Root() {
  const [monitor, setMonitor] = useState(readMonitor);

  if (!isConfigured) {
    return <Page title="Almost ready"><p className="text-zinc-400">This app has not been connected to its database yet.</p></Page>;
  }

  if (monitor) {
    return (
      <Monitor
        orgId={monitor.orgId}
        onConnected={(orgId) => {
          localStorage.setItem(MONITOR_KEY, orgId);
          setMonitor({ orgId });
        }}
        onExit={() => {
          localStorage.removeItem(MONITOR_KEY);
          window.history.replaceState(null, '', window.location.pathname);
          setMonitor(null);
        }}
      />
    );
  }
  return <Operator onUseAsMonitor={() => setMonitor({ orgId: null })} />;
}

function Operator({ onUseAsMonitor }: { onUseAsMonitor: () => void }) {
  const account = useAccount();
  const [now, setNow] = useState(Date.now());
  const [dialog, setDialog] = useState<'account' | 'monitor' | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30 * 1000);
    return () => clearInterval(timer);
  }, []);

  if (account.error) {
    return (
      <Page title="We could not open your account">
        <p className="text-zinc-400 mb-6">Please check the internet and try again.</p>
        <div className="space-y-3">
          <button className={primaryClass} onClick={() => window.location.reload()}>Try again</button>
          <button className={secondaryClass} onClick={() => void signOut(auth)}>Sign out</button>
        </div>
      </Page>
    );
  }
  if (account.loading) return <Page title="Opening..."><span /></Page>;

  const { user, org, license } = account;
  if (!user) return <Welcome onUseAsMonitor={onUseAsMonitor} />;
  if (account.isPlatformAdmin) return <OwnerPage now={now} />;
  if (!org) return <NameOrganization user={user} />;

  const access = getAccess(org, license, now);
  if (!access.allowed) {
    return (
      <Page title={access.kind === 'trial' ? 'Your free trial has ended' : 'Your license has ended'}>
        <AccountPanel org={org} license={license} access={access} />
      </Page>
    );
  }

  const endingSoon = access.daysLeft <= 7;
  const daysText = `${access.daysLeft} ${access.daysLeft === 1 ? 'day' : 'days'} left`;
  const navButton = 'flex items-center gap-1.5 text-xs bg-white/5 hover:bg-white/10 px-3 py-1.5 rounded-full transition-colors whitespace-nowrap';
  return (
    <>
      <App
        key={org.id}
        org={org}
        canEdit
        // The clock on this device may be wrong, so refresh what we know when the database says no.
        onAccessLost={() => setNow(Date.now())}
        navActions={
          <>
            <button onClick={() => setDialog('monitor')} title="Connect the TV monitor" aria-label="Monitor" className={`${navButton} text-zinc-300`}>
              <Tv className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Monitor</span>
            </button>
            <button onClick={() => setDialog('account')} title="Account and license" aria-label="Account" className={`${navButton} ${endingSoon ? 'text-amber-400' : 'text-zinc-300'}`}>
              <UserIcon className="w-3.5 h-3.5" />
              {access.kind === 'trial' ? <span><span className="hidden sm:inline">Trial: </span>{daysText}</span> : endingSoon ? daysText : <span className="hidden sm:inline">Account</span>}
            </button>
          </>
        }
      />
      {dialog && (
        <Dialog title={dialog === 'account' ? 'Account' : 'Connect the TV monitor'} onClose={() => setDialog(null)}>
          {dialog === 'account' ? <AccountPanel org={org} license={license} access={access} /> : <ConnectMonitor org={org} />}
        </Dialog>
      )}
    </>
  );
}
