import React from 'react';
import { Clock, X } from 'lucide-react';
import { APP_NAME } from '../brand';

export const inputClass =
  'w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 focus:outline-none focus:border-emerald-500';
export const primaryClass =
  'w-full bg-emerald-500 text-black font-bold py-3 px-4 rounded-xl hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white transition-colors disabled:opacity-50';
export const secondaryClass =
  'w-full bg-white/5 text-white font-semibold py-3 px-4 rounded-xl hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white transition-colors disabled:opacity-50';
export const linkClass = 'text-sm text-emerald-400 hover:text-emerald-300 underline underline-offset-4';

export function Page({ title, forTV, children }: { title: string; forTV?: boolean; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 font-sans flex items-center justify-center p-6">
      <div className={`w-full max-w-md ${forTV ? 'lg:[zoom:1.8]' : ''}`}>
        <div className="flex items-center gap-3 mb-8">
          <div className="w-10 h-10 bg-emerald-500 rounded-xl flex items-center justify-center">
            <Clock className="w-6 h-6 text-black" />
          </div>
          <span className="font-bold tracking-tight text-lg">{APP_NAME}</span>
        </div>
        <h1 className="text-3xl font-black tracking-tight mb-3">{title}</h1>
        {children}
      </div>
    </div>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/70 flex items-center justify-center p-4"
      onClick={onClose}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-zinc-900 text-zinc-100 border border-white/10 rounded-2xl p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-xl font-bold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="p-2 text-zinc-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
