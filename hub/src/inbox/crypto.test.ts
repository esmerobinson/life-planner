import { fromBase64, toBase64 } from "../journal/crypto";
import { importInboxPrivate, inboxAad, kidOf, newDropId, newInboxKey, openDrop, sealDrop, type SealedDrop } from "./crypto";
import { checkDrop, claudeFreeformId, INBOX_DAYS_BACK, isClaudeFreeformId } from "./drop";
import { MAX_FREEFORM_TEXT, MAX_FREEFORM_TITLE, newFreeformId } from "../journal/freeform";
import { addDays } from "../domain/dates";

// The Claude inbox's sealing (inbox/crypto.ts) and what an opened drop must be (inbox/drop.ts).
// Made-up words only.

const PAYLOAD = { v: 1, date: "2026-11-30", title: "Pretend Gorsemoor notes", text: "Pretend line one\nPretend line two", sentAt: 1_800_000_000_000 };

async function keyPair() {
  const k = await newInboxKey();
  return { ...k, privateKey: await importInboxPrivate(k.jwk) };
}

/** Flips one bit of a base64 value. */
function flip(b64: string, at = 0): string {
  const bytes = fromBase64(b64);
  bytes[at] = bytes[at]! ^ 1;
  return toBase64(bytes);
}

describe("seal and open", () => {
  it("round trip: what Claude seals to the public key opens with the private key", async () => {
    const k = await keyPair();
    const id = newDropId();
    const drop = await sealDrop(k.pub, id, PAYLOAD);
    expect(drop).toMatchObject({ v: 1, id, kid: k.kid });
    expect(drop.kid).toBe(await kidOf(fromBase64(k.pub)));
    expect(fromBase64(drop.epk)).toHaveLength(65);
    expect(drop.ct).not.toContain("Pretend");
    expect(await openDrop(k.privateKey, k.pub, drop)).toEqual(PAYLOAD);
  });

  it("every drop has its own ephemeral key and IV", async () => {
    const k = await keyPair();
    const a = await sealDrop(k.pub, newDropId(), PAYLOAD);
    const b = await sealDrop(k.pub, newDropId(), PAYLOAD);
    expect(a.epk).not.toBe(b.epk);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it("the private key is never extractable once imported", async () => {
    const k = await keyPair();
    expect(k.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey("jwk", k.privateKey)).rejects.toThrow();
  });

  it("a tampered blob, another id, another kid, another format or another key never opens", async () => {
    const k = await keyPair();
    const other = await keyPair();
    const drop = await sealDrop(k.pub, newDropId(), PAYLOAD);
    const tampered: SealedDrop[] = [
      { ...drop, ct: flip(drop.ct, 3) },
      { ...drop, iv: flip(drop.iv) },
      { ...drop, epk: flip(drop.epk, 40) },
      { ...drop, id: newDropId() },
      { ...drop, kid: other.kid },
      { ...drop, v: 2 as 1 },
    ];
    for (const t of tampered) await expect(openDrop(k.privateKey, k.pub, t)).rejects.toBeDefined();
    await expect(openDrop(other.privateKey, other.pub, drop)).rejects.toBeDefined();
  });

  it("the additional data names the format, the drop and the key", () => {
    expect(inboxAad("a".repeat(32), "b".repeat(16))).toBe(`esmeworld-inbox|v1|${"a".repeat(32)}|${"b".repeat(16)}`);
  });
});

describe("checkDrop", () => {
  const TODAY = "2026-12-01";
  it("takes a real day from the day it was sent back INBOX_DAYS_BACK days (a day's leeway either way), a title and words within the limits", () => {
    expect(checkDrop(PAYLOAD, TODAY)).toEqual({ ok: true, entry: PAYLOAD });
    expect(checkDrop({ ...PAYLOAD, date: TODAY }, TODAY).ok).toBe(true);
    expect(checkDrop({ ...PAYLOAD, date: addDays(TODAY, -INBOX_DAYS_BACK) }, TODAY).ok).toBe(true);
    // Leeway for clocks and time zones: a day either way on her devices, none in Claude's own check.
    expect(checkDrop({ ...PAYLOAD, date: addDays(TODAY, 1) }, TODAY).ok).toBe(true);
    expect(checkDrop({ ...PAYLOAD, date: addDays(TODAY, -INBOX_DAYS_BACK - 1) }, TODAY).ok).toBe(true);
    expect(checkDrop({ ...PAYLOAD, date: addDays(TODAY, 1) }, TODAY, 0)).toEqual({ ok: false, reason: "future_date" });
    expect(checkDrop({ ...PAYLOAD, date: addDays(TODAY, -INBOX_DAYS_BACK - 1) }, TODAY, 0)).toEqual({ ok: false, reason: "too_old" });
    // The title is stored as the form stores it: one line, trimmed.
    expect(checkDrop({ ...PAYLOAD, title: "  Pretend\ntwo lines " }, TODAY)).toMatchObject({ ok: true, entry: { title: "Pretend two lines" } });
  });

  it.each([
    [{ ...PAYLOAD, date: "2026-02-30" }, "bad_date"],
    [{ ...PAYLOAD, date: "30/11/2026" }, "bad_date"],
    [{ ...PAYLOAD, date: "2026-12-03" }, "future_date"],
    [{ ...PAYLOAD, date: addDays(TODAY, -INBOX_DAYS_BACK - 2) }, "too_old"],
    [{ ...PAYLOAD, title: "  " }, "no_title"],
    [{ ...PAYLOAD, title: "x".repeat(MAX_FREEFORM_TITLE + 1) }, "title_too_long"],
    [{ ...PAYLOAD, text: " \n " }, "no_text"],
    [{ ...PAYLOAD, text: "x".repeat(MAX_FREEFORM_TEXT + 1) }, "text_too_long"],
    [{ ...PAYLOAD, v: 2 }, "bad_shape"],
    [{ ...PAYLOAD, sentAt: "now" }, "bad_shape"],
    ["just words", "bad_shape"],
  ])("refuses %j as %s", (value, reason) => {
    expect(checkDrop(value, TODAY)).toEqual({ ok: false, reason });
  });
});

describe("ids", () => {
  it("a Claude entry's id comes from its drop alone; the app's own ids are never taken for one", () => {
    const id = claudeFreeformId("0123456789abcdef0123456789abcdef", 1_800_000_000_000);
    expect(id).toBe(`freeform:${(1_800_000_000_000).toString(36)}-c-0123456789abcdef0123456789abcdef`);
    expect(isClaudeFreeformId(id)).toBe(true);
    expect(id.length).toBeLessThanOrEqual(100);
    for (let i = 0; i < 50; i++) expect(isClaudeFreeformId(newFreeformId())).toBe(false);
  });
});
