"use client";

// Remote operations: every depot in the US network, rolled up by country → state → city → depot.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";
import { Badge, Card, PageHeader, Reveal, Stat } from "@/components/dashboard";
import { attention, kpis, type Alert } from "@/depot/ops";
import { REMOTE_OPS } from "@/depot/perms";
import { clockLabel, type Depot } from "@/depot/sim";
import { SITES, STATES, type Site } from "@/depot/sites";
import { PersonaPicker } from "@/depot/ui";
import { useAllDepots, usePersona } from "@/depot/useShared";

export default function OperationsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-slate-400">Loading network…</p>}>
      <Operations />
    </Suspense>
  );
}

interface Roll {
  depots: number;
  inDepot: number;
  ready: number;
  onRoad: number;
  chargersDown: number;
  chargers: number;
  loadKw: number;
  capKw: number;
  openTasks: number;
  overdue: number;
  critical: number;
  high: number;
}

function summarize(d: Depot, alerts: Alert[]): Roll {
  const k = kpis(d);
  return {
    depots: 1,
    inDepot: k.inDepot,
    ready: k.ready,
    onRoad: k.onRoad,
    chargersDown: k.totalChargers - k.usableChargers,
    chargers: k.totalChargers,
    loadKw: k.loadKw,
    capKw: k.capKw,
    openTasks: k.openTasks,
    overdue: d.tasks.filter((t) => t.status !== "done" && t.kind !== "charge" && t.dueAt < d.clock).length,
    critical: alerts.filter((a) => a.severity === "critical").length,
    high: alerts.filter((a) => a.severity === "high").length,
  };
}
const add = (a: Roll, b: Roll): Roll => Object.fromEntries(Object.keys(a).map((k) => [k, a[k as keyof Roll] + b[k as keyof Roll]])) as unknown as Roll;
const total = (rs: Roll[]) => rs.reduce(add);

function Operations() {
  const params = useSearchParams();
  const stateF = params.get("state");
  const cityF = params.get("city");
  const { persona, setPersona } = usePersona({ kind: "remote", id: REMOTE_OPS[0].id });
  const { states, status } = useAllDepots();

  const per = useMemo(
    () =>
      SITES.map((s) => {
        const d = states[s.id];
        const alerts = attention(d);
        return { site: s, depot: d, alerts, roll: summarize(d, alerts) };
      }),
    [states],
  );

  if (persona.kind !== "remote") {
    return (
      <>
        <PageHeader eyebrow="Remote operations" title="Network view" subtitle="Operations across every depot, by state and city." >
          <PersonaPicker persona={persona} onChange={setPersona} />
        </PageHeader>
        <Card title="Remote operations only">
          <p className="text-sm text-slate-300">🔒 This view is for remote operations. Switch &ldquo;Viewing as&rdquo; to a remote operator, or open your own depot.</p>
          <Link href={persona.kind === "staff" ? `/depot?site=${persona.depotId}` : "/depot"} className="mt-3 inline-block text-sm text-sky-300 hover:text-sky-200">
            Go to depot operations →
          </Link>
        </Card>
      </>
    );
  }

  const scoped = per.filter((p) => (!stateF || p.site.state === stateF) && (!cityF || p.site.city === cityF));
  const all = total(scoped.map((p) => p.roll));
  const level = cityF ? "depot" : stateF ? "city" : "state";
  const groups = new Map<string, typeof scoped>();
  for (const p of scoped) {
    const key = level === "state" ? p.site.state : level === "city" ? p.site.city : p.site.id;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const issues = scoped
    .flatMap((p) => p.alerts.filter((a) => a.severity !== "medium").map((a) => ({ a, site: p.site })))
    .sort((x, y) => (x.a.severity === y.a.severity ? 0 : x.a.severity === "critical" ? -1 : 1));
  const clocks = scoped.map((p) => p.depot.clock);

  const crumbs: { label: string; href?: string }[] = [{ label: "United States", href: stateF ? "/operations" : undefined }];
  if (stateF) crumbs.push({ label: STATES[stateF] ?? stateF, href: cityF ? `/operations?state=${stateF}` : undefined });
  if (cityF) crumbs.push({ label: cityF });

  return (
    <>
      <PageHeader
        eyebrow="Remote operations · simulated"
        title="Network view"
        subtitle="Every depot's live shift, rolled up by state and city. Drill down to a depot to act on it: remote operations has depot-manager permissions everywhere."
      >
        <PersonaPicker persona={persona} onChange={setPersona} />
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <nav aria-label="Breadcrumb" className="text-sm text-slate-400">
          {crumbs.map((c, i) => (
            <span key={c.label}>
              {i > 0 && " › "}
              {c.href ? (
                <Link href={c.href} className="hover:text-slate-200">
                  {c.label}
                </Link>
              ) : (
                <span className="text-slate-100">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
        <span className={`text-xs ${status === "live" ? "text-emerald-300" : status === "offline" ? "text-rose-300" : "text-slate-400"}`}>
          {status === "live" ? "● Live" : status === "offline" ? "● Offline" : "● Connecting…"}
        </span>
        {clocks.length > 0 && <span className="text-xs text-slate-500">Depot clocks {clockLabel(Math.min(...clocks))}–{clockLabel(Math.max(...clocks))}</span>}
      </div>

      <Reveal className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label="Depots" value={String(all.depots)} sub={`${groups.size} ${level === "state" ? "states" : level === "city" ? "cities" : "depots"}`} />
        <Stat label="Cars in depots" value={String(all.inDepot)} sub={`${all.ready} ready to dispatch`} />
        <Stat label="On the road" value={String(all.onRoad)} />
        <Stat label="Chargers down" value={String(all.chargersDown)} suffix={` / ${all.chargers}`} tone={all.chargersDown ? "text-amber-300" : "text-slate-50"} />
        <Stat label="Site load" value={(all.loadKw / 1000).toFixed(1)} suffix=" MW" sub={`${Math.round((all.loadKw / all.capKw) * 100)}% of combined limit`} />
        <Stat label="Needs attention" value={String(all.critical + all.high)} sub={`${all.critical} critical · ${all.overdue} tasks late`} tone={all.critical ? "text-rose-300" : "text-slate-50"} />
      </Reveal>

      <Reveal delay={0.05} className="grid gap-4 xl:grid-cols-3">
        <Card title={level === "state" ? "By state" : level === "city" ? `Cities in ${STATES[stateF!] ?? stateF}` : `Depots in ${cityF}`} className="xl:col-span-2">
          <div className="-mx-4 overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm" aria-label="Network rollup">
              <thead className="text-left text-xs text-slate-400">
                <tr className="border-b border-slate-800">
                  <th className="px-4 py-2 font-medium">{level === "state" ? "State" : level === "city" ? "City" : "Depot"}</th>
                  <th className="px-3 py-2 text-right font-medium">Depots</th>
                  <th className="px-3 py-2 text-right font-medium">In depot</th>
                  <th className="px-3 py-2 text-right font-medium">Ready</th>
                  <th className="px-3 py-2 text-right font-medium">Chargers down</th>
                  <th className="px-3 py-2 text-right font-medium">Load</th>
                  <th className="px-3 py-2 text-right font-medium">Late tasks</th>
                  <th className="px-4 py-2 font-medium">Alerts</th>
                </tr>
              </thead>
              <tbody>
                {[...groups.entries()].map(([key, list]) => {
                  const r = total(list.map((p) => p.roll));
                  const href = level === "state" ? `/operations?state=${key}` : level === "city" ? `/operations?state=${stateF}&city=${encodeURIComponent(key)}` : `/depot?site=${key}`;
                  const label = level === "state" ? STATES[key] ?? key : level === "city" ? key : list[0].site.name;
                  return (
                    <tr key={key} className="border-b border-slate-800/60">
                      <td className="px-4 py-2">
                        <Link href={href} className="font-medium text-sky-200 hover:text-sky-100">
                          {label} →
                        </Link>
                        {level === "depot" && <div className="text-xs text-slate-500">Clock {clockLabel(list[0].depot.clock)}</div>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-300">{r.depots}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-300">{r.inDepot}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-emerald-300">{r.ready}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${r.chargersDown ? "text-amber-300" : "text-slate-400"}`}>
                        {r.chargersDown} / {r.chargers}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-300">{Math.round((r.loadKw / r.capKw) * 100)}%</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${r.overdue ? "text-orange-300" : "text-slate-400"}`}>{r.overdue}</td>
                      <td className="px-4 py-2">
                        <div className="flex flex-wrap gap-1">
                          {r.critical > 0 && <Badge cls="bg-rose-500/15 text-rose-200 ring-rose-500/40">⛔ {r.critical} critical</Badge>}
                          {r.high > 0 && <Badge cls="bg-orange-500/15 text-orange-200 ring-orange-500/40">▲ {r.high} high</Badge>}
                          {!r.critical && !r.high && <span className="text-xs text-emerald-300">✓ OK</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title={`Critical & high issues (${issues.length})`}>
          {issues.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">✓ Nothing urgent in this area.</p>
          ) : (
            <ul className="max-h-[520px] space-y-2 overflow-y-auto pr-1" aria-label="Network issues">
              {issues.map(({ a, site }) => (
                <IssueRow key={`${site.id}-${a.id}`} a={a} site={site} />
              ))}
            </ul>
          )}
        </Card>
      </Reveal>
    </>
  );
}

function IssueRow({ a, site }: { a: Alert; site: Site }) {
  return (
    <li className="rounded-lg border border-white/5 bg-white/[0.02] p-2.5">
      <div className="flex items-center gap-2 text-xs">
        <Badge cls={a.severity === "critical" ? "bg-rose-500/15 text-rose-200 ring-rose-500/40" : "bg-orange-500/15 text-orange-200 ring-orange-500/40"}>
          {a.severity === "critical" ? "⛔ Critical" : "▲ High"}
        </Badge>
        <span className="text-slate-400">
          {site.city} · {site.name}
        </span>
      </div>
      <div className="mt-1 text-sm text-slate-100">{a.title}</div>
      <Link href={`/depot?site=${site.id}`} className="mt-1 inline-block text-xs text-sky-300 hover:text-sky-200">
        Open depot →
      </Link>
    </li>
  );
}
