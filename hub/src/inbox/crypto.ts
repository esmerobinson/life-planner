// The Claude inbox's sealing (docs/superpowers/specs/2026-12-01-claude-inbox-design.md), format 1.
// Only WebCrypto, so the same code runs in browsers, WKWebView, Node (tests) and Claude's sender
// script (scripts/claude-inbox.ts).
//
//   inbox key:  ECDH P-256 (X25519 is not in every WebKit we run on).
//   kid:        first 8 bytes of SHA-256(raw public point), 16 hex.
//   one drop:   a fresh ephemeral P-256 key; shared = ECDH(ephemeral, inbox public key);
//               key = HKDF-SHA256(shared, salt = epk ‖ inbox public, info "esmeworld-inbox-v1")
//               -> AES-GCM 256; random 96-bit IV; additional data
//               "esmeworld-inbox|v1|<drop id>|<kid>" (a blob moved to another id or key fails).
// Anyone with the public key can seal; only the private key (in Esme's journal) opens.

import { fromBase64, toBase64 } from "../journal/crypto";

export const INBOX_FORMAT = 1;
export const INBOX_INFO = "esmeworld-inbox-v1";
const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;

/** What a drop's ciphertext is bound to. */
export const inboxAad = (dropId: string, kid: string) => `esmeworld-inbox|v${INBOX_FORMAT}|${dropId}|${kid}`;

/** A sealed drop as sent to the server (nothing in it is readable without the private key). */
export interface SealedDrop {
  v: 1;
  /** 32 hex: chosen by the sender, random. */
  id: string;
  kid: string;
  /** Base64 raw ephemeral public point (65 bytes). */
  epk: string;
  iv: string;
  ct: string;
}

/** A private key as stored (sealed) in the journal. */
export interface InboxJwk {
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
  d: string;
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const utf8 = (s: string) => new TextEncoder().encode(s);

export async function kidOf(raw: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", raw as BufferSource)).subarray(0, 8));
}

/** A new inbox key pair: its kid, public point (base64) and private JWK (to be sealed at once). */
export async function newInboxKey(): Promise<{ kid: string; pub: string; jwk: InboxJwk }> {
  const pair = (await crypto.subtle.generateKey(CURVE, true, ["deriveBits"])) as CryptoKeyPair;
  const raw = new Uint8Array((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const j = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  if (!j.x || !j.y || !j.d) throw new Error("The inbox key could not be made.");
  return { kid: await kidOf(raw), pub: toBase64(raw), jwk: { kty: "EC", crv: "P-256", x: j.x, y: j.y, d: j.d } };
}

/** The private key from its JWK, non-extractable (derive only). */
export function importInboxPrivate(jwk: InboxJwk): Promise<CryptoKey> {
  return crypto.subtle.importKey("jwk", { ...jwk, ext: false }, CURVE, false, ["deriveBits"]);
}

async function aesKey(shared: ArrayBuffer, epk: Uint8Array, pub: Uint8Array, usage: "encrypt" | "decrypt"): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const salt = new Uint8Array(epk.length + pub.length);
  salt.set(epk);
  salt.set(pub, epk.length);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: utf8(INBOX_INFO) as BufferSource },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

/** Seals `payload` (JSON) to the inbox public key `pub` (base64 raw point) as drop `id`. */
export async function sealDrop(pub: string, id: string, payload: unknown): Promise<SealedDrop> {
  const pubRaw = fromBase64(pub);
  const kid = await kidOf(pubRaw);
  const recipient = await crypto.subtle.importKey("raw", pubRaw as BufferSource, CURVE, false, []);
  const eph = (await crypto.subtle.generateKey(CURVE, true, ["deriveBits"])) as CryptoKeyPair;
  const epk = new Uint8Array((await crypto.subtle.exportKey("raw", eph.publicKey)) as ArrayBuffer);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: recipient }, eph.privateKey, 256);
  const key = await aesKey(shared, epk, pubRaw, "encrypt");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: utf8(inboxAad(id, kid)) as BufferSource },
    key,
    utf8(JSON.stringify(payload)) as BufferSource,
  );
  return { v: 1, id, kid, epk: toBase64(epk), iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)) };
}

/**
 * Opens a drop with the inbox private key whose public point is `pub`. Throws when it was sealed
 * to another key, or anything in it (or its id, kid or format) was changed, or it is not JSON.
 */
export async function openDrop(privateKey: CryptoKey, pub: string, drop: SealedDrop): Promise<unknown> {
  if (drop.v !== INBOX_FORMAT) throw new Error("Another inbox format.");
  const pubRaw = fromBase64(pub);
  const epk = fromBase64(drop.epk);
  const eph = await crypto.subtle.importKey("raw", epk as BufferSource, CURVE, false, []);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: eph }, privateKey, 256);
  const key = await aesKey(shared, epk, pubRaw, "decrypt");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64(drop.iv) as BufferSource, additionalData: utf8(inboxAad(drop.id, drop.kid)) as BufferSource },
    key,
    fromBase64(drop.ct) as BufferSource,
  );
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(plain)) as unknown;
}

/** A new random drop id (32 hex). */
export const newDropId = (): string => hex(crypto.getRandomValues(new Uint8Array(16)));
