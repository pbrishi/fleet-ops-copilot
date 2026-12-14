"use client";

import { CarFront, Check, Construction, CreditCard, Flag, LockOpen, MapPin, Smartphone, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { pairingLink, useRide, type Sync } from "../rider-app/RideProvider";
import { allBelted, type State } from "../rider-app/trip";
import type { ActivityEvent } from "./machine";

// One visual language for the phone app and the in-car screens: smoked-glass panels, pill buttons,
// small uppercase status labels, and the same symbol for each step of the ride on both.

export const glass = "rounded-[22px] bg-black/40 text-white ring-1 ring-inset ring-white/10 backdrop-blur-2xl shadow-[0_10px_30px_rgba(0,0,0,0.25)]";
export const pill = {
  primary: "rounded-full bg-sky-500 font-semibold text-white transition active:scale-[0.98] disabled:bg-white/15 disabled:text-white/40",
  light: "rounded-full bg-white font-semibold text-slate-900 transition active:scale-[0.98] disabled:opacity-50",
  ghost: "rounded-full border border-white/20 font-medium text-white transition hover:bg-white/[0.06] active:scale-[0.98] disabled:opacity-40",
  danger: "rounded-full bg-rose-600/90 font-semibold text-white transition active:scale-[0.98] disabled:opacity-30",
};
export type Tone = "sky" | "emerald" | "amber" | "rose";
const TONE: Record<Tone, string> = { sky: "text-sky-300", emerald: "text-emerald-300", amber: "text-amber-300", rose: "text-rose-300" };

export function Label({ tone = "sky", children }: { tone?: Tone; children: React.ReactNode }) {
  return <div className={`text-[11px] font-medium uppercase tracking-wider ${TONE[tone]}`}>{children}</div>;
}

// Seatbelt symbol, as on a car's dashboard warning light: a seated person with a diagonal belt.
export function SeatbeltIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <circle cx="12" cy="4.2" r="2.2" />
      <path d="M8.5 21v-6.5c0-2.6 1.4-5.5 3.5-5.5s3.5 2.9 3.5 5.5V21" />
      <path d="M8.2 9.6 16.2 18.4" />
      <path d="M6 21h12" />
    </svg>
  );
}

// Steering wheel: the ride has started and the car is driving.
export function SteeringIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" className={className} aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="2.2" />
      <path d="M3.4 10.5 9.9 11.4M20.6 10.5 14.1 11.4M12 14.2V21" />
    </svg>
  );
}

// The steps of a ride, with the symbol both apps use for each.
export const STEPS = [
  { id: "booked", label: "Booked", Icon: Smartphone },
  { id: "on_way", label: "On the way", Icon: CarFront },
  { id: "arrived", label: "Car arrived", Icon: MapPin },
  { id: "doors", label: "Doors open", Icon: LockOpen },
  { id: "belt", label: "Seatbelts", Icon: SeatbeltIcon },
  { id: "driving", label: "Driving", Icon: SteeringIcon },
  { id: "dropoff", label: "Arrived", Icon: Flag },
  { id: "paid", label: "Paid", Icon: CreditCard },
] as const;

export function stepIndex(state: State): number {
  const t = state.trip;
  switch (state.phase) {
    case "matching": return 0;
    case "en_route": return 1;
    case "arrived_pickup": return t?.doors === "unlocked" ? 3 : 2;
    case "boarding": return allBelted(t) ? 5 : 4;
    case "in_trip":
    case "pulling_over":
    case "stopped_safe": return 5;
    case "arrived_destination":
    case "payment": return 6;
    case "complete": return 7;
    default: return -1;
  }
}

// Progress strip: done steps dim with a check, the current one lit, the rest faint.
export function RideSteps({ size = "md" }: { size?: "sm" | "md" }) {
  const { state } = useRide();
  const at = stepIndex(state);
  if (at < 0) return null;
  const done = state.phase === "complete";
  const box = size === "sm" ? "h-7 w-7" : "h-8 w-8";
  const icon = size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4";
  const hazard = ["pulling_over", "stopped_safe"].includes(state.phase);
  return (
    <ol className="flex items-center" aria-label={`Ride progress: ${STEPS[at].label}`}>
      {STEPS.map(({ id, label, Icon }, i) => {
        const current = i === at && !done;
        const past = i < at || done;
        return (
          <li key={id} className="flex flex-1 items-center last:flex-none" aria-current={current ? "step" : undefined} title={label}>
            <span
              className={`relative flex ${box} shrink-0 items-center justify-center rounded-full transition-colors ${
                current ? (hazard ? "bg-amber-400 text-slate-950" : "bg-sky-500 text-white shadow-[0_0_16px_rgba(56,189,248,0.55)]") : past ? "bg-white/15 text-white/80" : "bg-white/[0.06] text-white/30"
              }`}
            >
              {current && hazard ? <TriangleAlert className={icon} /> : <Icon className={icon} />}
              {past && <Check className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-400 p-px text-slate-950" strokeWidth={3} />}
            </span>
            {i < STEPS.length - 1 && <span className={`mx-1 h-px flex-1 ${past ? "bg-white/30" : "bg-white/10"}`} />}
          </li>
        );
      })}
    </ol>
  );
}

export function ProgressBar({ value, tone = "sky" }: { value: number; tone?: "sky" | "amber" }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-white/15">
      <div className={`h-full rounded-full transition-[width] duration-1000 ${tone === "amber" ? "bg-amber-400" : "bg-sky-500"}`} style={{ width: `${Math.round(value * 100)}%` }} />
    </div>
  );
}

// Shown on both apps while the car drives around a closure.
export function DetourNotice({ compact = false }: { compact?: boolean }) {
  const { state } = useRide();
  const d = state.trip?.detour;
  if (!d || !["in_trip", "pulling_over"].includes(state.phase)) return null;
  return (
    <div className={`flex items-start gap-2.5 rounded-xl bg-amber-400/15 text-amber-100 ${compact ? "px-3 py-2" : "px-3 py-2.5"}`} role="status">
      <Construction className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
      <div className="min-w-0 text-[12px] leading-snug">
        <b className="font-semibold text-amber-200">{d.reason}.</b> {d.where}. Rerouted{d.addedM > 50 ? `, about ${Math.max(1, Math.round(d.addedM / 7.2 / 60))} min longer` : ""}. Your fare doesn&apos;t change.
      </div>
    </div>
  );
}

// --- Sync status and activity log (shown beside both apps) -----------------------------------------

export function SyncStatus({ sync, here }: { sync: Sync; here: "app" | "cabin" }) {
  const other = here === "app" ? sync.clients.cabin : sync.clients.app;
  const [copied, setCopied] = useState(false);
  const link = sync.id && typeof window !== "undefined" ? pairingLink(sync.id, here === "app" ? "cabin" : "ride") : null;
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: the link is still visible to copy by hand.
    }
  };
  const dot = sync.status === "live" ? (other ? "bg-emerald-400" : "bg-sky-400") : sync.status === "connecting" ? "bg-slate-400" : "bg-amber-400";
  const text =
    sync.status === "offline"
      ? "Offline: this app is running the ride on its own"
      : sync.status === "connecting"
        ? "Connecting to the ride session…"
        : other
          ? `In sync with the ${here === "app" ? "in-car screens" : "rider app"}`
          : `Live. Open the ${here === "app" ? "in-car screens" : "rider app"} to follow along`;
  return (
    <div className="space-y-1.5 text-xs">
      <div className="flex items-center gap-2 text-slate-300">
        <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
        {text}
      </div>
      {link && (
        <div className="flex items-center gap-2 text-slate-500">
          <span className="min-w-0 truncate font-mono">{link.replace(/^https?:\/\//, "")}</span>
          <button onClick={copy} className="shrink-0 text-sky-300 hover:underline">
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
      )}
    </div>
  );
}

const SOURCE: Record<ActivityEvent["source"], { label: string; cls: string }> = {
  app: { label: "Phone", cls: "bg-sky-400/15 text-sky-200" },
  cabin: { label: "Car", cls: "bg-violet-400/15 text-violet-200" },
  demo: { label: "Demo", cls: "bg-white/10 text-slate-300" },
  system: { label: "System", cls: "bg-emerald-400/15 text-emerald-200" },
};
const nice = (p: string) => p.replace(/_/g, " ");

export function ActivityLog({ sync, className = "" }: { sync: Sync; className?: string }) {
  const events = [...sync.log].reverse();
  return (
    <section className={`rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm ${className}`} aria-label="Ride activity log">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold text-white">Activity log</h2>
        <span className="text-[11px] text-slate-500">from the server&apos;s state machine</span>
      </div>
      {events.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">{sync.status === "offline" ? "The ride session server isn't reachable, so nothing is being logged." : "Nothing yet. Every step of the ride appears here, from either app."}</p>
      ) : (
        <ol className="mt-2 max-h-72 space-y-1.5 overflow-y-auto pr-1 [scrollbar-width:thin]">
          {events.map((e) => (
            <li key={e.seq} className="flex items-start gap-2 text-xs">
              <span className="w-[52px] shrink-0 pt-0.5 tabular-nums text-slate-500">{new Date(e.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" }).replace(/\s?[AP]M/, "")}</span>
              <span className={`w-[50px] shrink-0 rounded-full px-1.5 py-0.5 text-center text-[10px] font-medium ${SOURCE[e.source].cls}`}>{SOURCE[e.source].label}</span>
              <span className="min-w-0 flex-1">
                <span className={e.ok ? "text-slate-200" : "text-amber-200"}>{e.ok ? e.label : `Refused: ${e.label}`}</span>
                {!e.ok && e.reason && <span className="block text-amber-200/70">{e.reason}</span>}
                {e.from !== e.to && <span className="block text-[10px] text-slate-500">{nice(e.from)} → {nice(e.to)}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
