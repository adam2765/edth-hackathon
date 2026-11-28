import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lastPositionOf, sendReport, stateful } from "../scripts/eval-radio";

let base = "";
let server: ReturnType<typeof createServer>;
let bodies: string[] = [];
let replies = 0;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      bodies.push(body);
      replies++;
      const first = replies === 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify(
          first
            ? { transcript: "I'm at Bérault metro.", resolution: { status: "resolved", evidence: { feature_id: "node/1" } } }
            : { transcript: "Я на Хрещатику.", resolution: { status: "ambiguous", candidates: [{ id: "street/1" }, { id: "node/2" }], question: "Which?" } },
        ),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address == null || typeof address === "string") throw new Error("no port");
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("radio harness client", () => {
  it("replays only a scenario whose steps carry track state", () => {
    const step = { id: "t1", lang: "en", callsign: "ALPHA 1", text: "I'm here.", expect: { status: "resolved" as const } };
    expect(stateful({ id: "plain", area: "vincennes", steps: [step] })).toBe(false);
    expect(stateful({ id: "tracks", area: "vincennes", steps: [step, { ...step, id: "t2", text: "Track 1 moved." }] })).toBe(true);
    expect(stateful({ id: "tracks", area: "vincennes", steps: [step, { ...step, id: "t2", expect: { status: "resolved" as const, track: { n: 1 } } }] })).toBe(true);
  });

  it("turns a case's from into the observer's point", () => {
    const base = { area: "vincennes" as const, text: "Je suis devant la mairie.", expect: {} };
    expect(lastPositionOf("vincennes", { ...base, id: "s-v4", from: { feature: "way/83816816" } })).toEqual({ lat: 48.84765, lon: 2.43977 });
    expect(lastPositionOf("izium", { ...base, area: "izium", id: "s-i9", from: { feature: "crossing/49.19046,37.27422" } })).toEqual({ lat: 49.19046, lon: 37.27422 });
  });

  it("sends the call sign and seq, then reads resolved and ambiguous", async () => {
    bodies = [];
    replies = 0;
    const audio = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/wav" });
    const a = await sendReport(base, { session: "vincennes-1", area: "vincennes", language: "en", callsign: "ALPHA 1", seq: 7, audio });
    expect(a.resolution?.status).toBe("resolved");
    expect(a.resolution?.evidence?.feature_id).toBe("node/1");
    expect(bodies[0]).toContain('name="callsign"');
    expect(bodies[0]).toContain("ALPHA 1");
    expect(bodies[0]).toContain('name="seq"');
    expect(bodies[0]).toContain("7");

    const b = await sendReport(base, { session: "kyiv-1", area: "kyiv", language: "uk", callsign: "BRAVO 1", seq: 1, audio });
    expect(b.resolution?.status).toBe("ambiguous");
    expect(b.resolution?.candidates?.map((c) => c.id)).toEqual(["street/1", "node/2"]);
    expect(b.resolution?.question).toBe("Which?");
  });
});
