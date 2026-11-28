"use client";

import { CircleCheck, Info, ShieldAlert, X } from "lucide-react";
import { createContext, useCallback, useContext, useState } from "react";

type Kind = "success" | "error" | "info";
interface Toast { id: number; kind: Kind; text: string }

const Ctx = createContext<(text: string, kind?: Kind) => void>(() => {});

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Kind = "success") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  const Icon = { success: CircleCheck, error: ShieldAlert, info: Info };
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-80 flex-col gap-2">
        {toasts.map((t) => {
          const I = Icon[t.kind];
          return (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm shadow-lg backdrop-blur animate-in ${
                t.kind === "error"
                  ? "border-rose-500/40 bg-rose-50/95 text-rose-800 dark:bg-rose-950/90 dark:text-rose-200"
                  : t.kind === "info"
                    ? "border-sky-500/40 bg-sky-50/95 text-sky-800 dark:bg-sky-950/90 dark:text-sky-200"
                    : "border-emerald-500/40 bg-emerald-50/95 text-emerald-800 dark:bg-emerald-950/90 dark:text-emerald-200"
              }`}
            >
              <I className="mt-0.5 size-4 shrink-0" />
              <span className="flex-1 whitespace-pre-line">{t.text}</span>
              <button onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))} aria-label="Dismiss"><X className="size-4 opacity-60" /></button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
