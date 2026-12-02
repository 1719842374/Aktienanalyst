/**
 * Die Karte 10 veröffentlicht den Risk-Adjusted Target, den sie gerade zeigt
 * (einschließlich nach refresh-risks). Das Fazit liest denselben Wert.
 * Die Veröffentlichung ändert keine Scores.
 */
import { useSyncExternalStore } from "react";
import type { Section10RiskTarget } from "../../../shared/section10-risk-target";

type Snap = { ticker: string; target: Section10RiskTarget; sig: string };

let snap: Snap | null = null;
const listeners = new Set<() => void>();
let pending = false;

function notify(): void {
  if (pending) return;
  pending = true;
  queueMicrotask(() => {
    pending = false;
    listeners.forEach((listener) => listener());
  });
}

export function publishSection10Target(ticker: string, target: Section10RiskTarget): void {
  const sig = `${ticker}\u0000${JSON.stringify(target)}`;
  if (snap && snap.sig === sig) return;
  snap = { ticker, target, sig };
  notify();
}

export function readSection10Target(ticker: string): Section10RiskTarget | null {
  if (!snap || snap.ticker !== ticker) return null;
  return snap.target;
}

export function resetSection10Target(): void {
  snap = null;
}

export function useSection10Target(ticker: string | null | undefined): Section10RiskTarget | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => (ticker ? readSection10Target(ticker) : null),
    () => null,
  );
}
