import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CachedTranscriber, FileSttCache } from "../lib/providers/sttCache";
import type { Transcriber } from "../lib/providers/transcriber";

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "stt-cache-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function fake(name = "mistral:test-model"): Transcriber & { calls: number } {
  const t = {
    name,
    calls: 0,
    async transcribe() {
      t.calls++;
      return { text: `words ${t.calls}`, language: "en" };
    },
  };
  return t;
}

describe("speech-to-text cache", () => {
  it("returns the same transcript without calling the provider again", async () => {
    const inner = fake();
    const cached = new CachedTranscriber(inner, new FileSttCache(dir));
    const audio = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/wav" });
    expect((await cached.transcribe(audio, "audio/wav", ["ALPHA 1"], { language: "en" })).text).toBe("words 1");
    expect((await cached.transcribe(audio, "audio/wav", ["ALPHA 1"], { language: "en" })).text).toBe("words 1");
    expect(inner.calls).toBe(1);
  });

  it("keys on the audio, the model and the request context", async () => {
    const inner = fake();
    const cache = new FileSttCache(dir);
    const cached = new CachedTranscriber(inner, cache);
    const a = new Blob([new Uint8Array([1, 2, 3])]);
    const b = new Blob([new Uint8Array([4, 5, 6])]);
    await cached.transcribe(a, "audio/wav", ["ALPHA 1"], { language: "en" });
    await cached.transcribe(a, "audio/wav", ["BRAVO 2"], { language: "en" });
    await cached.transcribe(a, "audio/wav", ["ALPHA 1"], { language: "fr" });
    await cached.transcribe(b, "audio/wav", ["ALPHA 1"], { language: "en" });
    expect(inner.calls).toBe(4);
    const other = new CachedTranscriber(fake("mistral:other"), cache);
    await other.transcribe(a, "audio/wav", ["ALPHA 1"], { language: "en" });
    expect(inner.calls).toBe(4);
  });

  it("writes one file per key in the data directory", async () => {
    const cached = new CachedTranscriber(fake(), new FileSttCache(dir));
    const audio = new Blob([new Uint8Array([9])]);
    await cached.transcribe(audio, "audio/wav", []);
    await cached.transcribe(audio, "audio/wav", []);
    const { readdir } = await import("node:fs/promises");
    expect((await readdir(dir)).filter((f) => f.endsWith(".json"))).toHaveLength(1);
  });

  it("does not cache a failed transcription", async () => {
    const inner = fake();
    const failing = { ...inner, transcribe: vi.fn(async () => { throw new Error("no"); }) };
    const cached = new CachedTranscriber(failing as unknown as Transcriber, new FileSttCache(dir));
    await expect(cached.transcribe(new Blob([new Uint8Array([1])]), "audio/wav", [])).rejects.toThrow("no");
    const { readdir } = await import("node:fs/promises");
    expect(await readdir(dir).catch(() => [])).toHaveLength(0);
  });
});
