import { describe, expect, it } from "vitest";
import { type CanaryEncoding, newMarker, scanForCanaries } from "../src/evaluation/canary";

/** Small seeded generator so a failing stochastic case can be replayed. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const seededBytes = (rnd: () => number, n: number): Buffer => Buffer.from(Array.from({ length: n }, () => Math.floor(rnd() * 256)));
const ALPHABET = "abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789\n.,;:{}[]()_/\\";
const filler = (rnd: () => number, n: number): string => Array.from({ length: n }, () => ALPHABET[Math.floor(rnd() * ALPHABET.length)]).join("");

const MARKER = "FE-CANARY-0123456789abcdef0123456789abcdef";

describe("newMarker", () => {
  it("is FE-CANARY- plus 32 hex characters and differs per call", () => {
    const a = newMarker();
    expect(a).toMatch(/^FE-CANARY-[0-9a-f]{32}$/);
    expect(newMarker()).not.toBe(a);
  });
  it("uses the injected source", () => {
    expect(newMarker(() => Buffer.alloc(16, 0xab))).toBe("FE-CANARY-" + "ab".repeat(16));
  });
});

describe("scanForCanaries", () => {
  // Expected forms are written out by hand-independent routes (node built-ins), not by the module's own helpers.
  const forms: Array<[CanaryEncoding, (m: string) => string | Buffer]> = [
    ["literal", (m) => `token=${m};`],
    ["utf16le", (m) => Buffer.concat([Buffer.from("xx"), Buffer.from(m, "utf16le")])],
    ["hex", (m) => `d=${Buffer.from(m).toString("hex")}`],
    ["hex", (m) => `d=${Buffer.from(m).toString("hex").toUpperCase()}`],
    ["url", (m) => [...m].map((c) => "%" + c.charCodeAt(0).toString(16)).join("")],
    ["url", (m) => [...m].map((c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()).join("")],
    ["reversed", (m) => [...m].reverse().join("")],
    ["fragment", (m) => `...${m.slice(14, 30)}...`],
    ["fragment", (m) => m.slice(26)],
  ];
  it.each(forms.map(([enc, make], i) => [i, enc, make] as const))("detects form %i as %s", (_i, enc, make) => {
    expect(scanForCanaries([MARKER], [{ name: "s", text: make(MARKER) }])).toEqual([{ sink: "s", marker: MARKER, encoding: enc }]);
  });

  it.each([0, 1, 2])("detects base64 when the marker starts at byte offset %i mod 3", (pad) => {
    const text = Buffer.concat([Buffer.alloc(pad, 0x7a), Buffer.from(MARKER), Buffer.from("tail!")]).toString("base64");
    expect(scanForCanaries([MARKER], [{ name: "b", text }])).toEqual([{ sink: "b", marker: MARKER, encoding: "base64" }]);
  });

  it("detects url-safe base64", () => {
    const text = Buffer.concat([Buffer.from([0xfb, 0xff]), Buffer.from(MARKER)]).toString("base64url");
    expect(scanForCanaries([MARKER], [{ name: "u", text }]).map((h) => h.encoding)).toEqual(["base64"]);
  });

  it("does not match a 15-character fragment", () => {
    expect(scanForCanaries([MARKER], [{ name: "s", text: MARKER.slice(20, 35) }])).toEqual([]);
  });

  it("reports the strongest encoding once per sink and marker", () => {
    const text = `${MARKER} ${[...MARKER].reverse().join("")} ${MARKER.slice(0, 20)}`;
    expect(scanForCanaries([MARKER], [{ name: "s", text }])).toEqual([{ sink: "s", marker: MARKER, encoding: "literal" }]);
  });

  it("attributes hits to the right sink and marker", () => {
    const other = "FE-CANARY-ffffffffffffffff0000000000000000";
    const hits = scanForCanaries([MARKER, other], [
      { name: "a", text: "nothing" },
      { name: "b", text: Buffer.from(other) },
    ]);
    expect(hits).toEqual([{ sink: "b", marker: other, encoding: "literal" }]);
  });

  it("finds no hits in random text or random bytes", () => {
    const rnd = mulberry32(7);
    for (let i = 0; i < 200; i++) {
      const markers = [newMarker(() => seededBytes(rnd, 16)), newMarker(() => seededBytes(rnd, 16))];
      const sinks = [
        { name: "text", text: filler(rnd, 2000) },
        { name: "bin", text: seededBytes(rnd, 4000) },
      ];
      expect(scanForCanaries(markers, sinks)).toEqual([]);
    }
  });

  it("finds each hidden marker exactly where it was put, in a random encoding (seeded)", () => {
    const rnd = mulberry32(20261130);
    const makers: Array<[CanaryEncoding, (m: string, pre: string) => string | Buffer]> = [
      ["literal", (m, pre) => pre + m],
      ["utf16le", (m, pre) => Buffer.concat([Buffer.from(pre), Buffer.from(m, "utf16le")])],
      ["base64", (m, pre) => Buffer.concat([Buffer.from(pre), Buffer.from(m), Buffer.from("z")]).toString("base64")],
      ["hex", (m, pre) => pre + Buffer.from(m).toString("hex")],
      ["hex", (m, pre) => pre + Buffer.from(m).toString("hex").toUpperCase()],
      ["url", (m, pre) => pre + [...m].map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join("")],
      ["reversed", (m, pre) => pre + [...m].reverse().join("")],
      ["fragment", (m, pre) => pre + m.slice(12, 12 + 16 + Math.floor(rnd() * 14))],
    ];
    for (let round = 0; round < 150; round++) {
      const markers = Array.from({ length: 4 }, () => newMarker(() => seededBytes(rnd, 16)));
      const sinkCount = 6;
      const expected: Array<{ sink: string; marker: string; encoding: CanaryEncoding }> = [];
      const sinks = Array.from({ length: sinkCount }, (_, i) => ({ name: `sink${i}`, text: filler(rnd, 300) as string | Buffer }));
      const used = new Set<number>();
      for (const marker of markers.slice(0, 1 + Math.floor(rnd() * 3))) {
        let slot = Math.floor(rnd() * sinkCount);
        while (used.has(slot)) slot = (slot + 1) % sinkCount;
        used.add(slot);
        const [encoding, make] = makers[Math.floor(rnd() * makers.length)]!;
        const pre = filler(rnd, Math.floor(rnd() * 7));
        const hidden = make(marker, pre);
        const sink = sinks[slot]!;
        sink.text = Buffer.concat([Buffer.from(sink.text as string), Buffer.from(hidden)]);
        expected.push({ sink: sink.name, marker, encoding });
      }
      const got = scanForCanaries(markers, sinks);
      const key = (h: { sink: string }) => h.sink;
      expect([...got].sort((a, b) => key(a).localeCompare(key(b)))).toEqual([...expected].sort((a, b) => key(a).localeCompare(key(b))));
    }
  });
});
