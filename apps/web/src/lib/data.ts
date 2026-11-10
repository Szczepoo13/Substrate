import type { Recording } from "@adh/types.ts";

export interface Loaded {
  rec: Recording;
  synthetic: boolean;
  source: string;
}

function isRecording(x: unknown): x is Recording {
  const r = x as Recording;
  return !!r && r.version === 1 && Array.isArray(r.frames) && Array.isArray(r.logs) && !!r.meta;
}

/** Replay mode: the recorded run, or (only if it's missing) the clearly-labelled synthetic dev fixture. */
export async function loadRecording(): Promise<Loaded> {
  const params = new URLSearchParams(window.location.search);
  const name = params.get("rec") ?? "demo";
  const url = `${import.meta.env.BASE_URL}recordings/${encodeURIComponent(name)}.json`;
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (res.ok) {
      // a dev server answers unknown paths with index.html, so parse rather than trust the status
      const text = await res.text();
      const json = JSON.parse(text);
      if (isRecording(json)) return { rec: json, synthetic: false, source: url };
    }
  } catch {
    // fall through to the fixture
  }
  const { syntheticRecording } = await import("../dev/syntheticRecording");
  return { rec: syntheticRecording(), synthetic: true, source: "synthetic dev fixture" };
}

export function isLiveMode(): boolean {
  const p = new URLSearchParams(window.location.search);
  return p.get("live") === "1" || import.meta.env.VITE_LIVE === "1";
}
