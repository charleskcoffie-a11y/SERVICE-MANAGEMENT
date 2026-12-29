import { useEffect, useState } from 'react';

export function OfflineNotice() {
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  if (online) return null;

  return (
    <div role="status" className="fixed top-16 left-0 right-0 z-40 bg-amber-500 text-black text-center text-sm font-semibold px-4 py-2">
      No internet. The timer may be out of date until you reconnect.
    </div>
  );
}
