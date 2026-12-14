"use client";

import { Check, CreditCard, Star } from "lucide-react";
import { useState } from "react";
import { BlurFade } from "@/components/ui/blur-fade";
import { metersToMiles } from "../geo";
import { fareBreakdown, usd } from "../pricing";
import { useProfile } from "../ProfileProvider";
import { useRide } from "../RideProvider";
import { Label, RideSteps, glass, pill } from "@/rides/ui";

export function Payment() {
  const { state, dispatch } = useRide();
  const t = state.trip!;
  const [paying, setPaying] = useState(false);
  const miles = t.endedEarly ? metersToMiles(t.tripDistanceM) : t.quote.miles;
  const mins = t.endedEarly ? ((t.tripEndedAt ?? 0) - (t.tripStartedAt ?? 0)) / 60 : t.quote.minutes;
  const b = fareBreakdown(miles, mins);
  const total = t.finalFare ?? t.quote.fare;

  // Placeholder until Stripe test mode is wired up (P5): simulates authorization.
  const pay = () => {
    setPaying(true);
    setTimeout(() => dispatch({ type: "PAID" }), 1400);
  };

  const rows: [string, number][] = t.endedEarly
    ? [["Base fare", b.base], [`Distance · ${miles.toFixed(1)} mi`, b.distance], [`Time · ${Math.max(1, Math.round(mins))} min`, b.time], ...(b.minimumTopUp > 0.004 ? [["Minimum fare adjustment", b.minimumTopUp] as [string, number]] : [])]
    : [["Trip fare (quoted)", total]];

  return (
    <div className="flex h-full flex-col px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[calc(var(--status-bar,env(safe-area-inset-top))+1.5rem)]">
      <RideSteps size="sm" />
      <div className="mt-5">
        <Label tone="emerald">Trip complete</Label>
      </div>
      <h2 className="mt-0.5 text-2xl font-semibold text-white">{t.destination.name}</h2>
      {t.endedEarly && <p className="mt-1 text-xs text-amber-200">Ended early after an emergency stop. You&apos;re charged only for the distance travelled.</p>}
      {t.detour && !t.endedEarly && <p className="mt-1 text-xs text-amber-200">{t.detour.reason}: rerouted around {t.detour.where.replace(/ closed.*/, "")}. Same quoted fare.</p>}

      <div className={`${glass} mt-6 p-5 text-center`}>
        <div className="flex items-center justify-center gap-2 text-sm text-white/60">
          <CreditCard className="h-4 w-4" /> Total
        </div>
        <BlurFade inView={false} delay={0.1}>
          <div className="mt-1 text-5xl font-extralight tabular-nums text-white">{usd(total)}</div>
        </BlurFade>
      </div>

      <ul className={`${glass} mt-3 space-y-2 p-4 text-sm`}>
        {rows.map(([label, value]) => (
          <li key={label} className="flex justify-between text-slate-300">
            <span>{label}</span>
            <span className="tabular-nums">{usd(value)}</span>
          </li>
        ))}
        <li className="flex justify-between border-t border-white/10 pt-2 font-semibold text-white">
          <span>Total</span>
          <span className="tabular-nums">{usd(total)}</span>
        </li>
      </ul>

      <div className="mt-auto space-y-2">
        <div className="flex items-center gap-2 rounded-full bg-white/[0.06] px-4 py-3 text-sm text-slate-300 ring-1 ring-inset ring-white/10">
          <CreditCard className="h-4 w-4" /> Visa •••• 4242 <span className="ml-auto text-xs text-slate-500">test card</span>
        </div>
        <button onClick={pay} disabled={paying} className={`${pill.light} w-full py-3.5 text-[15px]`}>
          {paying ? "Processing…" : `Pay ${usd(total)}`}
        </button>
        <p className="text-center text-[11px] text-slate-500">Demo payment. Stripe test mode (no real money) is coming in the next phase.</p>
      </div>
    </div>
  );
}

const CATEGORIES = [
  { key: "comfort", label: "Comfort" },
  { key: "timeToArrive", label: "Time to arrive" },
  { key: "rideQuality", label: "Ride quality" },
] as const;
type CategoryKey = (typeof CATEGORIES)[number]["key"];

function Stars({ value, onChange, size = "h-8 w-8", label }: { value: number; onChange: (n: number) => void; size?: string; label: string }) {
  return (
    <div className="flex gap-1" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} onClick={() => onChange(n)} aria-label={`${label}: ${n} star${n > 1 ? "s" : ""}`} aria-checked={value === n} role="radio" className="p-0.5">
          <Star className={`${size} transition ${n <= value ? "fill-amber-400 text-amber-400" : "text-slate-600"}`} />
        </button>
      ))}
    </div>
  );
}

export function Complete() {
  const { state, dispatch } = useRide();
  const { update } = useProfile();
  const t = state.trip!;
  const [overall, setOverall] = useState(0);
  const [details, setDetails] = useState<Partial<Record<CategoryKey, number>>>({});
  const [submitted, setSubmitted] = useState(false);

  const submit = () => {
    update((p) => ({ ...p, ratings: [...p.ratings, { at: new Date().toISOString(), vehicleId: t.vehicle?.id, overall, ...details }].slice(-50) }));
    setSubmitted(true);
    setTimeout(() => dispatch({ type: "DONE" }), 1200);
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[calc(var(--status-bar,env(safe-area-inset-top))+2rem)]">
      <RideSteps size="sm" />
      <div className="mt-6 flex flex-col items-center text-center">
        <BlurFade inView={false}>
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-slate-950">
            <Check className="h-7 w-7" />
          </div>
        </BlurFade>
        <h2 className="mt-4 text-2xl font-semibold text-white">Paid {usd(t.finalFare ?? t.quote.fare)}</h2>
        <p className="mt-1 text-sm text-slate-400">Receipt sent to your email (simulated).</p>
      </div>

      {submitted ? (
        <div className="mt-10 text-center text-sm text-emerald-200">Thanks for the feedback. It helps us improve every ride.</div>
      ) : (
        <>
          <div className="mt-7 text-center text-sm text-slate-300">How was your ride with {t.vehicle?.id}?</div>
          <div className="mt-2 flex justify-center">
            <Stars value={overall} onChange={setOverall} label="Overall" />
          </div>

          <div className={`${glass} mt-6 p-4`}>
            <div className="text-xs uppercase tracking-wider text-slate-500">Tell us more (optional)</div>
            <ul className="mt-3 space-y-3">
              {CATEGORIES.map((c) => (
                <li key={c.key} className="flex items-center justify-between gap-3">
                  <span className="text-sm text-slate-200">{c.label}</span>
                  <Stars value={details[c.key] ?? 0} onChange={(n) => setDetails((d) => ({ ...d, [c.key]: n }))} size="h-5 w-5" label={c.label} />
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-auto space-y-2 pt-6">
            <button onClick={submit} disabled={!overall} className={`${pill.primary} w-full py-3.5 text-[15px]`}>
              {overall ? "Submit rating" : "Tap the stars to rate"}
            </button>
            <button onClick={() => dispatch({ type: "DONE" })} className="w-full py-2 text-sm text-slate-400">
              Skip · back to home
            </button>
          </div>
        </>
      )}
    </div>
  );
}
