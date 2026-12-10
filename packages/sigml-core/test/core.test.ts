import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseSigml, planSign, dirVector, mirrorDir, translate, SigmlSyntaxError } from "../src/index";

const LEX = process.env.LEXICON_DIR ?? join(process.cwd(), "../../data/lexicon");

test("direction vectors follow HamNoSys signer space", () => {
  assert.deepEqual(dirVector("u"), [0, 1, 0]);
  assert.deepEqual(dirVector("r"), [-1, 0, 0]); // signer's right = -X for a +Z-facing avatar
  const ul = dirVector("ul");
  assert.ok(Math.abs(Math.hypot(...ul) - 1) < 1e-9);
  assert.equal(mirrorDir("ulo", { lr: true }), "uro");
});

test("parses a two-handed constellation sign (book)", () => {
  const [s] = parseSigml(readFileSync(join(LEX, "book.sigml"), "utf8"));
  assert.equal(s.gloss, "book");
  assert.equal(s.manual.dom.handshape, "finger23spread");
  assert.equal(s.manual.nondom?.handshape, "flat");
  assert.equal(s.manual.constellation?.dom?.location, "palm");
  assert.equal(s.manual.constellation?.at?.location, "chest");
  assert.equal(s.manual.motions[0].type, "directed");
});

test("rejects malformed XML and unconverted H-SiGML", () => {
  assert.throws(() => parseSigml("<sigml><hamgestural_sign>"), SigmlSyntaxError);
  assert.throws(() => parseSigml('<sigml><hns_sign gloss="x"/></sigml>'), /H-SiGML/);
});

test("every dictionary sign parses and plans without NaNs", () => {
  const files = readdirSync(LEX).filter((f) => f.endsWith(".sigml"));
  assert.ok(files.length > 800, `expected lexicon, got ${files.length}`);
  const unsupported = new Map<string, number>();
  const durations: number[] = [];
  for (const f of files) {
    const signs = parseSigml(readFileSync(join(LEX, f), "utf8"));
    assert.ok(signs.length >= 1, f);
    for (const s of signs) {
      s.unsupported.forEach((u) => unsupported.set(u, (unsupported.get(u) ?? 0) + 1));
      const plan = planSign(s);
      assert.ok(plan.duration > 0.2 && plan.duration < 12, `${f} duration ${plan.duration}`);
      durations.push(plan.duration);
      for (let k = 0; k <= 40; k++) {
        const fr = plan.sample((plan.duration * k) / 40);
        for (const h of [fr.dom, fr.nondom]) {
          if (!h) continue;
          for (const v of [...h.offset, ...h.wrist, h.mix]) assert.ok(Number.isFinite(v), `${f} NaN at k=${k}`);
          assert.ok(Math.hypot(...h.offset) < 0.6, `${f} offset too large ${h.offset}`);
        }
      }
    }
  }
  durations.sort((a, b) => a - b);
  console.log(`signs: ${durations.length}, median duration ${durations[durations.length >> 1].toFixed(2)} s, p90 ${durations[Math.floor(durations.length * 0.9)].toFixed(2)} s`);
  console.log("unsupported features:", Object.fromEntries(unsupported));
});

test("symmetric two-handed sign mirrors the non-dominant hand", () => {
  const [s] = parseSigml(readFileSync(join(LEX, "good.sigml"), "utf8"));
  const p = planSign(s);
  assert.ok(p.twoHanded);
  assert.equal(p.start.nondom?.config.palmor, "r"); // dominant palm "l" -> mirrored "r"
  const mid = p.sample(p.duration * 0.6);
  assert.ok(mid.dom.offset[0] * mid.nondom!.offset[0] <= 1e-9 || Math.abs(mid.dom.offset[0]) < 1e-6, "x mirrored");
});

test("repetition fromstart returns to the start between strokes", () => {
  const p = planSign(parseSigml(readFileSync(join(LEX, "hello.sigml"), "utf8"))[0]);
  const end = p.sample(p.duration);
  assert.ok(Math.hypot(...end.dom.offset) < 1e-6);
});

test("gloss: ISL word order", () => {
  const dict = new Set(["your", "name", "what", "you", "water", "want", "doctor", "call", "tomorrow"]);
  assert.deepEqual(translate("What is your name?", dict).gloss, ["YOUR", "NAME", "WHAT"]);
  assert.deepEqual(translate("Please call the doctor tomorrow", dict).gloss, ["TOMORROW", "DOCTOR", "CALL", "PLEASE"]);
  const r = translate("I have 2 cats!", dict);
  assert.ok(r.tokens.some((t) => t.kind === "number" && t.gloss === "2"));
});

test("palm orientation is relative to the finger direction (HamNoSys)", async () => {
  const { handFrame } = await import("../src/index");
  const close = (a: readonly number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);
  // fingers out: palm as written
  assert.ok(close(handFrame("o", "d", true).N, [0, -1, 0]));
  // fingers up + palm "d" -> palm faces out (CWASA "hello")
  assert.ok(close(handFrame("u", "d", true).N, [0, 0, 1]));
  // fingers up + palm "u" -> palm faces the signer
  assert.ok(close(handFrame("u", "u", true).N, [0, 0, -1]));
  // fingers up + palm "l" -> palm still faces left
  assert.ok(close(handFrame("u", "l", true).N, [1, 0, 0]));
});

test("tokens use the dictionary's own spelling (case-sensitive static hosting)", () => {
  const r = translate("I want water", ["I", "water", "want", "Is", "is"]);
  assert.deepEqual(r.tokens.map((t) => t.gloss), ["I", "water", "want"]);
  const spelled = translate("ox", ["O", "X"]);
  assert.deepEqual(spelled.tokens.map((t) => [t.kind, t.gloss]), [["letter", "O"], ["letter", "X"]]);
});
