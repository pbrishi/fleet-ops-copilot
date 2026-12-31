"use client";

// Access permissions: who holds which roles, and per-person grants / revokes on top of the role defaults.
// Editable by the depot manager (their crew) and remote operations (everyone, including managers).

import { Fragment } from "react";
import { Badge, Card } from "@/components/dashboard";
import { check } from "./ops";
import { ALL_CAPS, CAP_META, REMOTE_OPS, ROLE_NAMES, ROLE_ORDER, roleBaseCaps } from "./perms";
import type { Cap, Role, Staff } from "./sim";
import { useDepot } from "./ui";

const GROUPS = ["Tasks", "Chargers", "Site", "Admin"] as const;

export function AccessView() {
  const { state, viewer, run } = useDepot();
  const canManage = viewer.caps.has("access.manage");

  return (
    <div className="space-y-4">
      <Card title="Roles" action={<span className="text-xs text-slate-400">A person can hold several roles and gets each role&apos;s permissions</span>}>
        <div className="-mx-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs text-slate-400">
              <tr className="border-b border-slate-800">
                <th className="px-4 py-2 font-medium">Person</th>
                {ROLE_ORDER.map((r) => (
                  <th key={r} className="px-4 py-2 font-medium">
                    {ROLE_NAMES[r]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {state.staff.map((s) => (
                <tr key={s.id} className="border-b border-slate-800/60">
                  <td className="px-4 py-2 text-slate-100">
                    {s.name}
                    {viewer.actor?.id === s.id && <span className="ml-2 text-xs text-sky-300">you</span>}
                    <div className="text-xs text-slate-500">{s.shift}</div>
                  </td>
                  {ROLE_ORDER.map((r) => (
                    <td key={r} className="px-4 py-2">
                      <RoleBox s={s} role={r} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card
        title="Permissions"
        action={
          <span className="flex flex-wrap gap-3 text-xs text-slate-400">
            <span>✓ from role</span>
            <span className="text-emerald-300">＋ granted</span>
            <span className="text-rose-300">− revoked</span>
            <span>· not allowed</span>
          </span>
        }
      >
        {!canManage && <p className="mb-3 text-xs text-slate-400">🔒 You can see permissions but not change them. Depot managers and remote operations can.</p>}
        <div className="-mx-4 overflow-x-auto">
          <table className="w-full min-w-[1000px] text-xs">
            <thead className="text-left text-slate-400">
              <tr>
                <th className="px-4 pb-1 font-medium" />
                {GROUPS.map((g) => (
                  <th key={g} colSpan={ALL_CAPS.filter((c) => CAP_META[c].group === g).length} className="border-b border-slate-800 px-1 pb-1 text-center font-medium">
                    {g}
                  </th>
                ))}
              </tr>
              <tr className="border-b border-slate-800">
                <th className="px-4 py-2 font-medium">Person</th>
                {GROUPS.map((g) => (
                  <Fragment key={g}>
                    {ALL_CAPS.filter((c) => CAP_META[c].group === g).map((c) => (
                      <th key={c} className="w-20 px-1 py-2 text-center align-bottom font-medium leading-tight">
                        {CAP_META[c].label}
                      </th>
                    ))}
                  </Fragment>
                ))}
              </tr>
            </thead>
            <tbody>
              {state.staff.map((s) => (
                <tr key={s.id} className="border-b border-slate-800/60">
                  <td className="px-4 py-2 text-sm text-slate-100">
                    {s.name}
                    <div className="text-xs text-slate-500">{s.roles.map((r) => ROLE_NAMES[r]).join(" · ")}</div>
                  </td>
                  {GROUPS.map((g) => (
                    <Fragment key={g}>
                      {ALL_CAPS.filter((c) => CAP_META[c].group === g).map((c) => (
                        <td key={c} className="px-1 py-2 text-center">
                          <CapCell s={s} cap={c} />
                        </td>
                      ))}
                    </Fragment>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Remote operations">
        <ul className="space-y-2 text-sm">
          {REMOTE_OPS.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2">
              <span className="text-slate-100">{r.name}</span>
              <span className="text-xs text-slate-400">{r.title}</span>
              <Badge cls="bg-violet-500/15 text-violet-200 ring-violet-500/30">Depot-manager permissions at every depot</Badge>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-slate-500">Remote operators can change any depot&apos;s access, including depot managers. Depot managers can change their own crew, but not other managers or access management itself. Every change is in the audit history.</p>
      </Card>
    </div>
  );

  function RoleBox({ s, role }: { s: Staff; role: Role }) {
    const has = s.roles.includes(role);
    const next = has ? s.roles.filter((r) => r !== role) : [...s.roles, role];
    const action = { type: "SET_ROLES" as const, staffId: s.id, roles: next };
    const why = check(state, action, viewer.actor);
    return (
      <label className={`inline-flex items-center gap-1.5 ${why ? "cursor-not-allowed" : "cursor-pointer"}`} title={why ?? undefined}>
        <input type="checkbox" className="accent-sky-400" checked={has} disabled={!!why} onChange={() => run(action)} aria-label={`${s.name}: ${ROLE_NAMES[role]}`} />
        {why && canManage && <span aria-hidden className="text-[10px]">🔒</span>}
      </label>
    );
  }

  function CapCell({ s, cap }: { s: Staff; cap: Cap }) {
    const fromRole = roleBaseCaps(s.roles).has(cap);
    const granted = s.grants.includes(cap);
    const revoked = s.revokes.includes(cap);
    // Click cycles: role default ↔ revoked, or not allowed ↔ granted.
    const mode = revoked || granted ? "default" : fromRole ? "revoke" : "grant";
    const action = { type: "SET_CAP" as const, staffId: s.id, cap, mode: mode as "grant" | "revoke" | "default" };
    const why = check(state, action, viewer.actor);
    const [sym, tone, desc] = revoked ? ["−", "text-rose-300 bg-rose-500/10", "revoked"] : granted ? ["＋", "text-emerald-300 bg-emerald-500/10", "granted"] : fromRole ? ["✓", "text-slate-200", "from role"] : ["·", "text-slate-600", "not allowed"];
    const label = `${s.name}: ${CAP_META[cap].label}, ${desc}`;
    return (
      <button
        className={`h-7 w-9 rounded-md border border-white/5 text-sm ${tone} ${why ? "cursor-not-allowed opacity-70" : "hover:border-white/25"}`}
        disabled={!!why}
        title={why ? `${desc} · ${why}` : `${desc} · click to ${mode === "default" ? "reset to role default" : mode}`}
        aria-label={label}
        onClick={() => run(action)}
      >
        {sym}
      </button>
    );
  }
}
