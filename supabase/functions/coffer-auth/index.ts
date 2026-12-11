import { createClient } from "npm:@supabase/supabase-js";
import { isAddress, verifyMessage } from "npm:viem";

const TEN_MINUTES_MS = 10 * 60 * 1000;
const NONCE_RE = /^[0-9a-f]{16}$/i;

const ALLOWED_ORIGINS = (Deno.env.get("APP_ORIGIN") ?? "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

function corsHeaders(origin: string | null): Record<string, string> {
  const allowOrigin =
    ALLOWED_ORIGINS.length === 0
      ? "*"
      : origin && ALLOWED_ORIGINS.includes(origin)
      ? origin
      : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "content-type, authorization, apikey",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

function parseSignInMessage(message: string) {
  if (typeof message !== "string" || message.length < 32 || message.length > 4096) return null;
  const lines = message.split(/\r?\n/);
  const address = lines[1]?.trim() ?? "";
  const nonce = /^Nonce:\s*(.+)$/m.exec(message)?.[1]?.trim() ?? "";
  const issuedAt = /^Issued At:\s*(.+)$/m.exec(message)?.[1]?.trim() ?? "";
  const uri = /^URI:\s*(.+)$/m.exec(message)?.[1]?.trim();
  if (!address || !nonce || !issuedAt) return null;
  return { address, nonce, issuedAt, uri };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request.headers.get("origin")) });
  }
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed." }), {
      status: 405,
      headers: { ...corsHeaders(request.headers.get("origin")), "Content-Type": "application/json" },
    });
  }

  const requestOrigin = request.headers.get("origin");
  if (ALLOWED_ORIGINS.length > 0 && requestOrigin && !ALLOWED_ORIGINS.includes(requestOrigin)) {
    return new Response(JSON.stringify({ error: "Origin not allowed." }), {
      status: 403,
      headers: { ...corsHeaders(requestOrigin), "Content-Type": "application/json" },
    });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? Deno.env.get("VITE_SUPABASE_URL") ?? "";
    const secretKey = Deno.env.get("SUPABASE_SECRET_KEY") ?? "";
    if (!supabaseUrl || !secretKey) {
      throw new Error("Server is missing SUPABASE_URL or SUPABASE_SECRET_KEY.");
    }

    const input = await request.json();
    if (!input || typeof input.message !== "string" || typeof input.signature !== "string") {
      throw new Error("Invalid authentication payload.");
    }
    if (!isAddress(input.address)) throw new Error("Invalid wallet address.");

    const parsed = parseSignInMessage(input.message);
    if (!parsed) throw new Error("Invalid sign-in message.");
    if (parsed.address.toLowerCase() !== input.address.toLowerCase()) {
      throw new Error("Signed address does not match the claimed wallet.");
    }
    if (!NONCE_RE.test(parsed.nonce)) throw new Error("Invalid sign-in nonce.");

    const issuedMs = Date.parse(parsed.issuedAt);
    if (!Number.isFinite(issuedMs) || Math.abs(Date.now() - issuedMs) > TEN_MINUTES_MS) {
      throw new Error("Sign-in message is expired. Please sign in again.");
    }

    const origin = request.headers.get("origin");
    if (origin && parsed.uri) {
      if (new URL(parsed.uri).origin !== origin) {
        throw new Error("Sign-in message was issued for a different site.");
      }
    }

    const valid = await verifyMessage({
      address: input.address,
      message: input.message,
      signature: input.signature,
    });
    if (!valid) throw new Error("Wallet signature verification failed.");

    const address = input.address.toLowerCase();
    const email = `${address}@wallet.coffer.xyz`;
    const admin = createClient(supabaseUrl, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const { error: nonceError } = await admin
      .from("auth_nonces")
      .insert({ nonce: parsed.nonce, wallet_address: address });
    if (nonceError) {
      if (nonceError.code === "23505") {
        throw new Error("Sign-in nonce already used. Please sign in again.");
      }
      if (nonceError.code !== "42P01" && nonceError.code !== "PGRST205") {
        throw new Error("Could not record the sign-in nonce.");
      }
    } else {
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      await admin.from("auth_nonces").delete().lt("created_at", cutoff);
    }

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

    return new Response(
      JSON.stringify({
        mode: "supabase-otp",
        email,
        otp: link.data.properties.email_otp,
        address,
        expiresAt: Math.floor(Date.now() / 1000) + 60 * 60,
      }),
      { status: 200, headers: { ...corsHeaders(request.headers.get("origin")), "Content-Type": "application/json" } }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : "Wallet authentication failed." }),
      { status: 401, headers: { ...corsHeaders(request.headers.get("origin")), "Content-Type": "application/json" } }
    );
  }
});
