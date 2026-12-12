"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SilentRecordingError, speak, startRecording } from "@/lib/audio";
import { DEFAULT_VOICE } from "@/rider/voices";
import { parseCommand, type AssistantAction } from "./tasks";

export type AssistantState = "idle" | "listening" | "thinking" | "speaking";

const MAX_LISTEN_MS = 8000;

// The in-car voice assistant: listen → think → speak. Exposes a live level (0-1) for the waveform:
// the microphone while listening, a speech-like envelope while speaking.
export function useAssistant({ context, onActions, voiceOn }: { context: () => unknown; onActions: (a: AssistantAction[]) => void; voiceOn: boolean }) {
  const [state, setState] = useState<AssistantState>("idle");
  const [heard, setHeard] = useState<string | null>(null);
  const [reply, setReply] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const level = useRef(0);
  const stateRef = useRef<AssistantState>("idle");
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const recorder = useRef<Awaited<ReturnType<typeof startRecording>> | null>(null);
  const stopSpeech = useRef<(() => void) | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onActionsRef = useRef(onActions);
  const contextRef = useRef(context);
  useEffect(() => {
    onActionsRef.current = onActions;
    contextRef.current = context;
  });

  useEffect(
    () => () => {
      stopSpeech.current?.();
      recorder.current?.cancel();
    },
    [],
  );

  // Captions fade a few seconds after the assistant finishes.
  const scheduleClear = () => {
    if (clearTimer.current) clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(() => {
      setHeard(null);
      setReply(null);
    }, 6000);
  };

  const respond = useCallback(
    (text: string, actions: AssistantAction[], withAudio: boolean) => {
      setReply(text);
      onActionsRef.current(actions);
      setState("speaking");
      const done = () => {
        stopSpeech.current = null;
        level.current = 0;
        setState((s) => (s === "speaking" ? "idle" : s));
        scheduleClear();
      };
      if (withAudio) {
        stopSpeech.current = speak(text, DEFAULT_VOICE, done);
      } else {
        // Captions only: keep the wave "speaking" for about the time it takes to read.
        const id = setTimeout(done, Math.min(6000, 900 + text.split(" ").length * 260));
        stopSpeech.current = () => clearTimeout(id);
      }
    },
    [],
  );

  const ask = useCallback(
    async (turn: { text: string } | { audio: string }) => {
      setState("thinking");
      if (clearTimer.current) clearTimeout(clearTimer.current);
      setReply(null);
      try {
        const res = await fetch("/api/cabin-assistant", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...turn, context: contextRef.current() }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json();
        setOffline(false);
        if ("audio" in turn) setHeard(data.transcript || "…");
        respond(data.reply, data.actions ?? [], voiceOn && !data.no_speech);
      } catch {
        // Live assistant unavailable: typed commands still work with the keyword fallback.
        setOffline(true);
        if ("text" in turn) {
          const r = parseCommand(turn.text);
          respond(r.reply, r.actions, false);
        } else respond("Voice is offline right now. Try one of the suggestions instead.", [], false);
      }
    },
    [respond, voiceOn],
  );

  const sendText = useCallback(
    (text: string) => {
      if (!text.trim() || state === "thinking") return;
      stopSpeech.current?.();
      setHeard(text.trim());
      ask({ text: text.trim() });
    },
    [ask, state],
  );

  const toggleListen = useCallback(async () => {
    if (state === "listening") {
      stateRef.current = "thinking";
      setState("thinking");
      level.current = 0;
      try {
        const audio = await recorder.current!.stop();
        await ask({ audio });
      } catch (e) {
        setState("idle");
        setReply(e instanceof SilentRecordingError ? "I didn't hear anything. Check your microphone and try again." : "Couldn't process that. Try again or tap a suggestion.");
        scheduleClear();
      }
      return;
    }
    if (state === "speaking") {
      stopSpeech.current?.();
      setState("idle");
      return;
    }
    if (state !== "idle") return;
    try {
      setHeard(null);
      setReply(null);
      recorder.current = await startRecording(MAX_LISTEN_MS, (l) => (level.current = l));
      setState("listening");
      // Auto-stop at the limit: send what we have.
      stateRef.current = "listening";
      recorder.current.done.then(
        (audio) => {
          if (stateRef.current !== "listening") return; // stopped by the rider: already sent
          stateRef.current = "thinking";
          ask({ audio });
        },
        () => {
          if (stateRef.current === "listening") setState("idle");
        },
      );
    } catch {
      setReply("Microphone access is blocked. Allow it in your browser, or tap a suggestion.");
      scheduleClear();
    }
  }, [state, ask]);

  return { state, heard, reply, offline, level, sendText, toggleListen };
}
