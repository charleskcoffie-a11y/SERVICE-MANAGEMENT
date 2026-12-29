import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<unknown>;
}

const DISMISSED_KEY = 'service-management-install-dismissed';

const isInstalled = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

// iPadOS reports itself as a Mac, so check for a touch screen too.
const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 0);

// The browser can fire this before React mounts, so listen from module load.
let savedPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const setSavedPrompt = (event: BeforeInstallPromptEvent | null) => {
  savedPrompt = event;
  listeners.forEach((listener) => listener());
};
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  setSavedPrompt(event as BeforeInstallPromptEvent);
});
window.addEventListener('appinstalled', () => setSavedPrompt(null));

export function InstallPrompt({ society }: { society: string }) {
  const [prompt, setPrompt] = useState(savedPrompt);
  const [showSteps, setShowSteps] = useState(false);
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISSED_KEY) === 'true');

  useEffect(() => {
    const update = () => setPrompt(savedPrompt);
    update();
    listeners.add(update);
    return () => { listeners.delete(update); };
  }, []);

  if (dismissed || isInstalled() || (!prompt && !isIOS())) return null;

  const install = async () => {
    if (!prompt) {
      // Put the society in the address and drop the manifest so iOS saves that address (see index.html).
      const url = new URL(window.location.href);
      url.searchParams.set('society', society);
      window.history.replaceState(null, '', url);
      document.querySelector('link[rel="manifest"]')?.remove();
      setShowSteps(!showSteps);
      return;
    }
    // A prompt can only be shown once; the browser sends a new one if it is declined.
    setSavedPrompt(null);
    await prompt.prompt();
  };

  const dismiss = () => {
    localStorage.setItem(DISMISSED_KEY, 'true');
    setDismissed(true);
  };

  return (
    <div className="fixed bottom-16 left-6 z-40 max-w-[calc(100vw-8rem)] text-left">
      {showSteps && (
        <div className="mb-2 bg-zinc-900 border border-white/10 rounded-2xl p-4 text-sm text-zinc-200 shadow-2xl">
          <p className="font-semibold mb-2">Add to your Home Screen</p>
          <ol className="list-decimal pl-5 space-y-1 text-zinc-300">
            <li>Tap your browser's Share button.</li>
            <li>Tap "Add to Home Screen".</li>
            <li>Tap "Add".</li>
          </ol>
        </div>
      )}
      <div className="inline-flex items-center bg-emerald-500 text-black rounded-full shadow-2xl">
        <button onClick={install} className="flex items-center gap-2 pl-4 pr-2 py-3 text-sm font-semibold">
          <Download className="w-4 h-4" />
          Install app
        </button>
        <button onClick={dismiss} aria-label="Hide install button" className="pl-2 pr-4 py-3">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
