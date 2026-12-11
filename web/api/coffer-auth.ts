import { createHmac } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { isAddress, verifyMessage } from "viem";

export interface WalletAuthRequest {
  address: string;
  message: string;
  signature: `0x${string}`;
}

export interface WalletAuthResult {
  mode: "custom-jwt" | "supabase-otp";
  token?: string;
  email?: string;
  otp?: string;
  address: string;
  expiresAt: number;
}

export interface WalletAuthOptions {
  jwtSecret?: string;
  supabaseUrl?: string;
  supabaseSecretKey?: string;
  expectedOrigin?: string;
  now?: number;
  ttlSeconds?: number;
}

const TEN_MINUTES_MS = 10 * 60 * 1000;
const NONCE_RE = /^[0-9a-f]{16}$/i;
const NONCE_TTL_MS = 24 * 60 * 60 * 1000;

// Best-effort replay guard for deployments without a Supabase service key.
// Production should persist nonces in the auth_nonces table (see schema.sql).
const memoryNonces = new Set<string>();

function nonceKey(address: string, nonce: string): string {
  return `${address}:${nonce}`;
}

async function consumeNonce(
  nonce: string,
  address: string,
  options: WalletAuthOptions
): Promise<void> {
  if (options.supabaseUrl && options.supabaseSecretKey) {
    const admin = createClient(options.supabaseUrl, options.supabaseSecretKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { error } = await admin
      .from("auth_nonces")
      .insert({ nonce, wallet_address: address });
    if (error) {
      if (error.code === "23505") {
        throw new Error("Sign-in nonce already used. Please sign in again.");
      }
      // Table not migrated yet: degrade to in-memory replay protection.
      if (error.code === "42P01" || error.code === "PGRST205") {
        const key = nonceKey(address, nonce);
        if (memoryNonces.has(key)) {
          throw new Error("Sign-in nonce already used. Please sign in again.");
        }
        memoryNonces.add(key);
        return;
      }
      throw new Error("Could not record the sign-in nonce.");
    }
    const cutoff = new Date(Date.now() - NONCE_TTL_MS).toISOString();
    await admin.from("auth_nonces").delete().lt("created_at", cutoff);
    return;
  }

  const key = nonceKey(address, nonce);
  if (memoryNonces.has(key)) {
    throw new Error("Sign-in nonce already used. Please sign in again.");
  }
  memoryNonces.add(key);
  if (memoryNonces.size > 50_000) memoryNonces.clear();
}

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

function signJwt(address: string, secret: string, ttlSeconds: number, nowMs: number) {
  const issuedAt = Math.floor(nowMs / 1000);
  const expiresAt = issuedAt + ttlSeconds;
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      aud: "authenticated",
      iat: issuedAt,
      exp: expiresAt,
      sub: address,
      role: "authenticated",
      iss: "coffer",
      app: "coffer",
      wallet_address: address,
    })
  );
  const signature = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url");
  return { token: `${header}.${payload}.${signature}`, expiresAt };
}

interface ParsedSignInMessage {
  address: string;
  nonce: string;
  issuedAt: string;
  uri?: string;
}

export function parseSignInMessage(message: string): ParsedSignInMessage | null {
  if (typeof message !== "string" || message.length < 32 || message.length > 4096) return null;
  const lines = message.split(/\r?\n/);
  const address = lines[1]?.trim() ?? "";
  const nonce = /^Nonce:\s*(.+)$/m.exec(message)?.[1]?.trim() ?? "";
  const issuedAt = /^Issued At:\s*(.+)$/m.exec(message)?.[1]?.trim() ?? "";
  const uri = /^URI:\s*(.+)$/m.exec(message)?.[1]?.trim();
  if (!address || !nonce || !issuedAt) return null;
  return { address, nonce, issuedAt, uri };
}

async function verifySignedLogin(input: WalletAuthRequest, options: WalletAuthOptions) {
  if (!input || typeof input.message !== "string" || typeof input.signature !== "string") {
    throw new Error("Invalid authentication payload.");
  }
  if (!isAddress(input.address)) {
    throw new Error("Invalid wallet address.");
  }

  const parsed = parseSignInMessage(input.message);
  if (!parsed) throw new Error("Invalid sign-in message.");
  if (parsed.address.toLowerCase() !== input.address.toLowerCase()) {
    throw new Error("Signed address does not match the claimed wallet.");
  }
  if (!NONCE_RE.test(parsed.nonce)) throw new Error("Invalid sign-in nonce.");

  const nowMs = options.now ?? Date.now();
  const issuedMs = Date.parse(parsed.issuedAt);
  if (!Number.isFinite(issuedMs) || Math.abs(nowMs - issuedMs) > TEN_MINUTES_MS) {
    throw new Error("Sign-in message is expired. Please sign in again.");
  }

  if (options.expectedOrigin && parsed.uri) {
    try {
      if (new URL(parsed.uri).origin !== options.expectedOrigin) {
        throw new Error("Sign-in message was issued for a different site.");
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("different site")) throw error;
      throw new Error("Invalid sign-in message URI.");
    }
  }

  const valid = await verifyMessage({
    address: input.address as `0x${string}`,
    message: input.message,
    signature: input.signature,
  });
  if (!valid) {
    throw new Error("Wallet signature verification failed.");
  }

  await consumeNonce(parsed.nonce, input.address.toLowerCase(), options);

  return input.address.toLowerCase();
}

async function issueSupabaseOtp(
  address: string,
  supabaseUrl: string,
  supabaseSecretKey: string
): Promise<WalletAuthResult> {
  const admin = createClient(supabaseUrl, supabaseSecretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const email = `${address}@wallet.coffer.xyz`;

  let link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (link.error) {
    const created = await admin.auth.admin.createUser({
      email,
      email_confirm: true,
      app_metadata: { wallet_address: address },
      user_metadata: { wallet_address: address },
    });
    if (created.error && created.error.status !== 422) {
      throw new Error(created.error.message);
    }
    link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  }

  if (link.error) {
    throw new Error(link.error.message);
  }

  const user = link.data?.user;
  if (user && user.app_metadata?.wallet_address !== address) {
    await admin.auth.admin.updateUserById(user.id, {
      app_metadata: { ...user.app_metadata, wallet_address: address },
    });
    link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  }

  if (!link.data?.properties?.email_otp) {
    throw new Error(link.error?.message ?? "Could not issue a wallet session.");
  }

  return {
    mode: "supabase-otp",
    email,
    otp: link.data.properties.email_otp,
    address,
    expiresAt: Math.floor(Date.now() / 1000) + 60 * 60,
  };
}

export async function verifyWalletLogin(
  input: WalletAuthRequest,
  options: WalletAuthOptions
): Promise<WalletAuthResult> {
  const address = await verifySignedLogin(input, options);

  if (options.supabaseUrl && options.supabaseSecretKey) {
    return issueSupabaseOtp(address, options.supabaseUrl, options.supabaseSecretKey);
  }

  if (!options.jwtSecret) {
    throw new Error("Server is missing SUPABASE_SECRET_KEY or SUPABASE_JWT_SECRET.");
  }

  const { token, expiresAt } = signJwt(
    address,
    options.jwtSecret,
    options.ttlSeconds ?? 12 * 60 * 60,
    options.now ?? Date.now()
  );
  return { mode: "custom-jwt", token, address, expiresAt };
}

const ALLOWED_ORIGINS = (process.env.APP_ORIGIN ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

function corsHeaders(origin: string | undefined): Record<string, string> {
  const allowOrigin =
    ALLOWED_ORIGINS.length === 0
      ? "*"
      : origin && ALLOWED_ORIGINS.includes(origin)
      ? origin
      : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

export default async function handler(req: any, res: any) {
  const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
  Object.entries(corsHeaders(origin)).forEach(([key, value]) => res.setHeader(key, value));

  if (ALLOWED_ORIGINS.length > 0 && origin && !ALLOWED_ORIGINS.includes(origin)) {
    res.statusCode = 403;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Origin not allowed." }));
    return;
  }

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== "POST") {
    res.statusCode = 405;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: "Method not allowed." }));
    return;
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const result = await verifyWalletLogin(body, {
      jwtSecret: process.env.SUPABASE_JWT_SECRET,
      supabaseUrl: process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL,
      supabaseSecretKey: process.env.SUPABASE_SECRET_KEY,
      expectedOrigin: origin,
    });
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(result));
  } catch (error) {
    res.statusCode = 401;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({ error: error instanceof Error ? error.message : "Wallet authentication failed." })
    );
  }
}
