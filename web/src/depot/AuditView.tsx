"use client";

// Audit history: every action and every completed task, by timeline or by person.
// Rendered only when its tab is open; past shifts are replayed from their logs on demand.

import { useMemo, useState } from "react";
import { Card } from "@/components/dashboard";
import { REMOTE_OPS } from "./perms";
import { replay, type DepotDoc } from "./shift";
import { clockLabel, END_CLOCK, TASK_META, type AuditCategory, type AuditEntry, type Depot } from "./sim";
import type { Site } from "./sites";
import { btn } from "./ui";

const CATS: { id: AuditCategory | "all" | "completed"; label: string }[] = [
  { id: "all", label: "Everything" },
  { id: "completed", label: "Completed tasks" },
  { id: "task", label: "Tasks" },
  { id: "charger", label: "Chargers" },
  { id: "car", label: "Cars in / out" },
  { id: "safety", label: "Safety" },
  { id: "energy", label: "Energy" },
  { id: "access", label: "Access" },
  { id: "alert", label: "Alerts" },
];

const isCompletion = (e: AuditEntry) => e.category === "task" && / completed |^Charging complete/.test(e.text);

export function AuditView({ site, doc, live }: { site: Site; doc: DepotDoc | null; live: Depot }) {
  const [shiftId, setShiftId] = useState<string>("current");
  const [cat, setCat] = useState<(typeof CATS)[number]["id"]>("completed");
  const [person, setPerson] = useState<string>("all");
  const [span, setSpan] = useState<number>(0); // minutes back; 0 = whole shift
  const [view, setView] = useState<"timeline" | "person">("timeline");

  const past = useMemo(() => doc?.past ?? [], [doc]);
  const depot = useMemo(() => {
    if (shiftId === "current") return live;
    const sh = past.find((p) => p.id === shiftId);
    return sh ? replay(site, sh, END_CLOCK) : live;
  }, [shiftId, live, past, site]);

  const names = useMemo(() => {
    const m = new Map<string, string>();
    depot.staff.forEach((s) => m.set(s.id, s.name));
    REMOTE_OPS.forEach((r) => m.set(r.id, r.name));
    m.set("system", "System");
    return m;
  }, [depot]);
  const personOf = (e: AuditEntry) => e.worker ?? e.actor.id;

  const rows = useMemo(() => {
    const from = span ? depot.clock - span : -Infinity;
    return depot.audit
      .filter((e) => e.at >= from)
      .filter((e) => (cat === "all" ? true : cat === "completed" ? isCompletion(e) : e.category === cat))
      .filter((e) => person === "all" || personOf(e) === person || e.actor.id === person)
      .reverse();
  }, [depot, cat, person, span]);

  const people = useMemo(() => {
    const ids = new Set(depot.audit.flatMap((e) => [e.actor.id, e.worker].filter(Boolean) as string[]));
    return [...ids].sort((a, b) => (names.get(a) ?? a).localeCompare(names.get(b) ?? b));
  }, [depot, names]);

  const byHour = useMemo(() => {
    const groups = new Map<number, AuditEntry[]>();
    for (const e of rows) {
      const h = Math.floor(e.at / 60);
      groups.set(h, [...(groups.get(h) ?? []), e]);
    }
    return [...groups.entries()];
  }, [rows]);

  const byPerson = useMemo(() => {
    const groups = new Map<string, AuditEntry[]>();
    for (const e of rows) groups.set(personOf(e), [...(groups.get(personOf(e)) ?? []), e]);
    return [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [rows]);

  const csv = () => {
    const lines = [["time", "category", "acted by", "worker", "target", "event"], ...rows.map((e) => [clockLabel(e.at), e.category, e.actor.name, e.worker ? names.get(e.worker) ?? e.worker : "", e.target ?? "", e.text])];
    const blob = new Blob([lines.map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${site.id}-audit-${shiftId}.csv`;
    a.click();
  };

  const select = "rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";
  return (
    <Card title="Audit history" action={<span className="text-xs text-slate-400">Shared: every device sees the same log</span>}>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-xs text-slate-400">
          Shift
          <select className={`${select} mt-1 block`} value={shiftId} onChange={(e) => setShiftId(e.target.value)} aria-label="Shift">
            <option value="current">Current shift (live)</option>
            {past.map((p) => (
              <option key={p.id} value={p.id}>
                Earlier shift · started {new Date(p.startedWall).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-400">
          Show
          <select className={`${select} mt-1 block`} value={cat} onChange={(e) => setCat(e.target.value as typeof cat)} aria-label="Category">
            {CATS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-400">
          Person
          <select className={`${select} mt-1 block`} value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Person">
            <option value="all">Everyone</option>
            {people.map((id) => (
              <option key={id} value={id}>
                {names.get(id) ?? id}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-400">
          Time
          <select className={`${select} mt-1 block`} value={span} onChange={(e) => setSpan(Number(e.target.value))} aria-label="Time window">
            <option value={0}>Whole shift</option>
            <option value={30}>Last 30 min</option>
            <option value={60}>Last hour</option>
            <option value={120}>Last 2 hours</option>
          </select>
        </label>
        <div className="flex rounded-lg border border-white/10 p-0.5" role="group" aria-label="Group by">
          {(["timeline", "person"] as const).map((v) => (
            <button key={v} onClick={() => setView(v)} aria-pressed={view === v} className={`rounded-md px-3 py-1 text-xs ${view === v ? "bg-sky-500/20 text-sky-200" : "text-slate-400 hover:text-slate-200"}`}>
              {v === "timeline" ? "By time" : "By person"}
            </button>
          ))}
        </div>
        <button className={`${btn} ml-auto`} onClick={csv}>
          Download CSV
        </button>
      </div>

      <p className="mb-3 text-xs text-slate-400" aria-live="polite">
        {rows.length} {rows.length === 1 ? "entry" : "entries"}
        {cat === "completed" && ` · ${rows.length} completed tasks`}
      </p>

      {rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-400">Nothing matches these filters yet.</p>
      ) : view === "timeline" ? (
        <div className="max-h-[560px] space-y-4 overflow-y-auto pr-1">
          {byHour.map(([h, list]) => (
            <section key={h}>
              <h3 className="sticky top-0 bg-slate-950/90 py-1 text-xs font-medium text-slate-400 backdrop-blur">
                {clockLabel(h * 60)} – {clockLabel(h * 60 + 60)} · {list.length}
              </h3>
              <ol className="space-y-1">
                {list.map((e) => (
                  <Row key={e.n} e={e} names={names} />
                ))}
              </ol>
            </section>
          ))}
        </div>
      ) : (
        <div className="grid max-h-[560px] gap-3 overflow-y-auto pr-1 md:grid-cols-2">
          {byPerson.map(([id, list]) => {
            const done = list.filter(isCompletion).length;
            return (
              <section key={id} className="rounded-lg border border-white/5 bg-white/[0.02] p-3">
                <h3 className="flex items-baseline justify-between text-sm font-medium text-slate-100">
                  {names.get(id) ?? id}
                  <span className="text-xs font-normal text-slate-400">
                    {done} completed · {list.length} total
                  </span>
                </h3>
                <ol className="mt-2 max-h-56 space-y-1 overflow-y-auto">
                  {list.map((e) => (
                    <Row key={e.n} e={e} names={names} compact />
                  ))}
                </ol>
              </section>
            );
          })}
        </div>
      )}
    </Card>
  );
}

const CAT_TONE: Record<AuditCategory, string> = {
  task: "text-sky-300",
  charger: "text-violet-300",
  car: "text-slate-400",
  safety: "text-rose-300",
  energy: "text-amber-300",
  access: "text-emerald-300",
  alert: "text-orange-300",
  sim: "text-slate-500",
};

function Row({ e, names, compact }: { e: AuditEntry; names: Map<string, string>; compact?: boolean }) {
  const by = e.actor.kind === "system" ? "System" : e.actor.name;
  return (
    <li className="flex gap-3 text-xs text-slate-300">
      <span className="w-16 shrink-0 tabular-nums text-slate-500">{clockLabel(e.at)}</span>
      <span className={`w-16 shrink-0 ${CAT_TONE[e.category]}`}>{e.taskKind ? TASK_META[e.taskKind].label.split(" ")[0] : e.category}</span>
      <span className="min-w-0 flex-1">
        {e.text}
        {!compact && (
          <span className="ml-2 text-slate-500">
            · by {by}
            {e.worker && e.worker !== e.actor.id ? ` · work by ${names.get(e.worker) ?? e.worker}` : ""}
          </span>
        )}
      </span>
    </li>
  );
}
