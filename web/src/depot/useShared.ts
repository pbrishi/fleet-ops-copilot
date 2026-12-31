"use client";

// Browser side of the shared depot: fetch the shift log, replay it to "now", poll for changes,
// and post actions. Every tab and device replays the same log, so they all agree.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { check, type DepotAction } from "./ops";
import type { Persona } from "./perms";
import { currentScale, initialDepot, Replayer, simAt, type DepotDoc, type Shift } from "./shift";
import type { ActorRef, Depot } from "./sim";
import { siteById, SITES, type Site } from "./sites";

export type SyncStatus = "connecting" | "live" | "offline";

export function useSharedDepot(siteId: string) {
  const site = siteById(siteId) ?? SITES[0];
  const [state, setState] = useState<Depot>(() => initialDepot(site));
  const [doc, setDoc] = useState<DepotDoc | null>(null);
  const [status, setStatus] = useState<SyncStatus>("connecting");
  const [store, setStore] = useState<string>("");
  const replayer = useRef<{ shiftId: string; r: Replayer } | null>(null);
  const offset = useRef(0);
  const docRef = useRef<DepotDoc | null>(null);

  const adopt = useCallback((d: DepotDoc, serverNow: number) => {
    offset.current = serverNow - Date.now();
    docRef.current = d;
    setDoc(d);
  }, []);

  const tick = useCallback(() => {
    const d = docRef.current;
    if (!d) return;
    if (replayer.current?.shiftId !== d.current.id) replayer.current = { shiftId: d.current.id, r: new Replayer(site) };
    const next = replayer.current.r.sync(d.current.actions, simAt(d.current, Date.now() + offset.current));
    setState((prev) => (prev === next ? prev : next));
  }, [site]);

  useEffect(() => {
    let stop = false;
    replayer.current = null;
    docRef.current = null;
    const load = async () => {
      try {
        const res = await fetch(`/api/depots/${site.id}`, { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        setStore(res.headers.get("x-depot-store") ?? "");
        const body = (await res.json()) as { now: number; doc: DepotDoc };
        if (stop) return;
        adopt(body.doc, body.now);
        setStatus("live");
        tick();
      } catch {
        if (!stop) setStatus("offline");
      }
    };
    load();
    const poll = setInterval(load, 2000);
    const t = setInterval(tick, 500);
    return () => {
      stop = true;
      clearInterval(poll);
      clearInterval(t);
    };
  }, [site.id, adopt, tick]);

  const [error, setError] = useState<string | null>(null);
  const dispatch = useCallback(
    async (action: DepotAction, persona: Persona, actor: ActorRef | null) => {
      const why = check(state, action, actor);
      if (why) {
        setError(why);
        return false;
      }
      try {
        const res = await fetch(`/api/depots/${site.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, persona, at: state.clock }) });
        const body = await res.json();
        if (body.doc) adopt(body.doc, body.now);
        tick();
        if (!res.ok) {
          setError(body.reason ?? "Couldn't apply that");
          return false;
        }
        setError(null);
        return true;
      } catch {
        setError("Offline: action not sent");
        return false;
      }
    },
    [site.id, state, adopt, tick],
  );

  const scale = doc ? currentScale(doc.current) : 30;
  return { site, state, doc, status, store, dispatch, error, clearError: () => setError(null), scale };
}

// All depots at once, for remote operations.
export function useAllDepots() {
  const [states, setStates] = useState<Record<string, Depot>>(() => Object.fromEntries(SITES.map((s) => [s.id, initialDepot(s)])));
  const [status, setStatus] = useState<SyncStatus>("connecting");
  const shifts = useRef<Record<string, Shift>>({});
  const replayers = useRef<Record<string, { shiftId: string; r: Replayer }>>({});
  const offset = useRef(0);

  useEffect(() => {
    let stop = false;
    const tick = () => {
      const now = Date.now() + offset.current;
      const next: Record<string, Depot> = {};
      let changed = false;
      for (const s of SITES) {
        const sh = shifts.current[s.id];
        if (!sh) continue;
        if (replayers.current[s.id]?.shiftId !== sh.id) replayers.current[s.id] = { shiftId: sh.id, r: new Replayer(s) };
        next[s.id] = replayers.current[s.id].r.sync(sh.actions, simAt(sh, now));
        changed = true;
      }
      if (changed) setStates((prev) => ({ ...prev, ...next }));
    };
    const load = async () => {
      try {
        const res = await fetch("/api/depots", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { now: number; shifts: Shift[] };
        if (stop) return;
        offset.current = body.now - Date.now();
        for (const sh of body.shifts) shifts.current[sh.siteId] = sh;
        setStatus("live");
        tick();
      } catch {
        if (!stop) setStatus("offline");
      }
    };
    load();
    const poll = setInterval(load, 3000);
    const t = setInterval(tick, 1000);
    return () => {
      stop = true;
      clearInterval(poll);
      clearInterval(t);
    };
  }, []);

  return { states, status };
}

// Who you're "signed in" as. Stored per browser; it's a demo switcher, not authentication.
const KEY = "copilot-depot:persona:v1";
export function usePersona(fallback: Persona) {
  const [persona, setPersonaState] = useState<Persona>(fallback);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after hydration
      if (raw) setPersonaState(JSON.parse(raw));
    } catch {}
  }, []);
  const setPersona = useCallback((p: Persona) => {
    setPersonaState(p);
    try {
      localStorage.setItem(KEY, JSON.stringify(p));
    } catch {}
  }, []);
  return useMemo(() => ({ persona, setPersona }), [persona, setPersona]);
}

export type { Site };
