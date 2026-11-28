/**
 * A cache of speech-to-text results, kept under `.data/stt-cache` and out of git.
 *
 * The key is the model plus a SHA-256 of the audio, and the request's language, prompt, bias terms
 * and diarization setting: the same clip asked in a different context is not a hit. The cache is
 * server-side, so a repeated preparation clip or a rerun does not call the provider again.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TranscribeOptions, TranscribeResult, Transcriber } from "./transcriber";

export interface SttCacheEntry extends TranscribeResult {
  model: string;
  at: string;
}

export class FileSttCache {
  constructor(readonly dir = process.env.STT_CACHE_DIR ?? ".data/stt-cache") {}

  key(model: string, audio: Buffer, biasTerms: string[], opts?: TranscribeOptions): string {
    return createHash("sha256")
      .update(model).update("\0")
      .update(audio).update("\0")
      .update(opts?.language ?? "").update("\0")
      .update(opts?.prompt ?? "").update("\0")
      .update(biasTerms.join("\0")).update("\0")
      .update(process.env.MISTRAL_STT_DIARIZE ?? "").update("\0")
      .update(process.env.WHISPER_MODEL ?? "")
      .digest("hex");
  }

  async get(key: string): Promise<SttCacheEntry | null> {
    try {
      return JSON.parse(await readFile(join(this.dir, `${key}.json`), "utf8")) as SttCacheEntry;
    } catch {
      return null;
    }
  }

  async set(key: string, entry: SttCacheEntry): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const file = join(this.dir, `${key}.json`);
    const tmp = `${file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(entry), "utf8");
    await rename(tmp, file);
  }
}

export class CachedTranscriber implements Transcriber {
  readonly name: string;

  constructor(private inner: Transcriber, private cache = new FileSttCache()) {
    this.name = inner.name;
  }

  async transcribe(audio: Blob, mime: string, biasTerms: string[], opts?: TranscribeOptions): Promise<TranscribeResult> {
    const bytes = Buffer.from(await audio.arrayBuffer());
    const key = this.cache.key(this.inner.name, bytes, biasTerms, opts);
    const hit = await this.cache.get(key);
    if (hit) return { text: hit.text, language: hit.language };
    const result = await this.inner.transcribe(new Blob([bytes], { type: mime || audio.type }), mime, biasTerms, opts);
    await this.cache
      .set(key, { text: result.text, language: result.language, model: this.inner.name, at: new Date().toISOString() })
      .catch(() => undefined);
    return result;
  }
}
