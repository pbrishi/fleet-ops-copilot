"use client";

import { createContext, useContext, type ReactNode } from "react";
import { check, type DepotAction } from "./ops";
import { REMOTE_OPS, ROLE_NAMES, type Persona, type Viewer } from "./perms";
import { initialDepot } from "./shift";
import type { Depot } from "./sim";
import { SITES, STATES } from "./sites";

export const btn =
  "inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs text-slate-200 transition hover:border-white/25 hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-white/[0.04]";
export const btnPrimary =
  "inline-flex items-center gap-1 rounded-md bg-sky-500 px-2.5 py-1 text-xs font-medium text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-300";

interface Ctx {
  state: Depot;
  viewer: Viewer;
  run: (a: DepotAction) => void;
}
const DepotCtx = createContext<Ctx | null>(null);
export const DepotProvider = ({ value, children }: { value: Ctx; children: ReactNode }) => <DepotCtx.Provider value={value}>{children}</DepotCtx.Provider>;
export function useDepot() {
  const c = useContext(DepotCtx);
  if (!c) throw new Error("useDepot outside DepotProvider");
  return c;
}

// A button that knows whether the current person may do this. Locked buttons stay visible with the reason.
export function ActButton({ action, children, primary, className = "" }: { action: DepotAction; children: ReactNode; primary?: boolean; className?: string }) {
  const { state, viewer, run } = useDepot();
  const why = check(state, action, viewer.actor);
  return (
    <button className={`${primary ? btnPrimary : btn} ${className}`} disabled={!!why} title={why ?? undefined} aria-disabled={!!why} onClick={() => run(action)}>
      {why && <span aria-hidden>🔒</span>}
      {children}
      {why && <span className="sr-only">(locked: {why})</span>}
    </button>
  );
}

// "Viewing as" switcher: remote ops, any crew member of the current depot, or a guest.
export function PersonaPicker({ persona, onChange, siteId }: { persona: Persona; onChange: (p: Persona) => void; siteId?: string }) {
  const site = SITES.find((s) => s.id === siteId);
  const staff = site ? initialDepot(site).staff : [];
  const value = persona.kind === "remote" ? `remote:${persona.id}` : persona.kind === "staff" ? `staff:${persona.depotId}:${persona.staffId}` : "viewer";
  const otherDepot = persona.kind === "staff" && persona.depotId !== siteId;
  return (
    <label className="flex items-center gap-2 text-xs text-slate-400">
      <span>Viewing as</span>
      <select
        aria-label="Viewing as"
        value={value}
        onChange={(e) => {
          const [kind, a, b] = e.target.value.split(":");
          onChange(kind === "remote" ? { kind: "remote", id: a } : kind === "staff" ? { kind: "staff", depotId: a, staffId: b } : { kind: "viewer" });
        }}
        className="max-w-[22rem] rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
      >
        <optgroup label="Remote operations">
          {REMOTE_OPS.map((r) => (
            <option key={r.id} value={`remote:${r.id}`}>
              {r.name} · {r.title}
            </option>
          ))}
        </optgroup>
        {site && (
          <optgroup label={`${site.name} crew`}>
            {staff.map((s) => (
              <option key={s.id} value={`staff:${site.id}:${s.id}`}>
                {s.name} · {s.roles.map((r) => ROLE_NAMES[r]).join(", ")}
              </option>
            ))}
          </optgroup>
        )}
        {otherDepot && <option value={value}>Crew at another depot (view only here)</option>}
        <option value="viewer">Guest · view only</option>
      </select>
    </label>
  );
}

export function WhoAmI({ viewer }: { viewer: Viewer }) {
  const tone = viewer.remote ? "border-violet-400/30 bg-violet-500/10 text-violet-200" : viewer.actor ? "border-sky-400/30 bg-sky-500/10 text-sky-200" : "border-white/10 bg-white/[0.03] text-slate-300";
  return (
    <div className={`inline-flex flex-wrap items-center gap-x-2 rounded-lg border px-3 py-1.5 text-xs ${tone}`} aria-live="polite">
      <span className="font-medium text-slate-100">{viewer.label}</span>
      <span>{viewer.roleLabel}</span>
      {viewer.remote && <span className="text-violet-300">· depot-manager permissions at every depot</span>}
      {viewer.elsewhere && <span>· you work at another depot, so this one is view only</span>}
      {!viewer.actor && !viewer.elsewhere && <span>· actions are locked</span>}
    </div>
  );
}

export const siteLabel = (id: string) => {
  const s = SITES.find((x) => x.id === id);
  return s ? `${s.name} · ${s.city}, ${s.state}` : id;
};
export { STATES };
