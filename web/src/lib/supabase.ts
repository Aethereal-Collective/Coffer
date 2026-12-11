import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
const AUTH_ENDPOINT = (import.meta.env.VITE_AUTH_ENDPOINT as string | undefined) || "/api/coffer-auth";

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error("Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in environment.");
}

let authToken: string | null = null;

export function setSupabaseAuthToken(token: string | null) {
  authToken = token;
}

export function getSupabaseAuthToken(): string | null {
  return authToken;
}

export function getSupabase(_walletAddress?: string): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    accessToken: async () => authToken,
  });
}

export interface WalletAuthResult {
  token: string;
  address: string;
  expiresAt: number;
}

interface WalletAuthResponse extends Partial<WalletAuthResult> {
  mode?: "custom-jwt" | "supabase-otp";
  email?: string;
  otp?: string;
  error?: string;
}

export async function authenticateWallet(params: {
  address: string;
  message: string;
  signature: `0x${string}`;
}): Promise<WalletAuthResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (AUTH_ENDPOINT.includes("/functions/v1/")) {
    headers.apikey = SUPABASE_ANON_KEY;
    headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
  }
  const response = await fetch(AUTH_ENDPOINT, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
  });
  const payload = (await response.json().catch(() => ({}))) as WalletAuthResponse;
  if (!response.ok) {
    throw new Error(payload.error || "Server wallet verification failed.");
  }

  if (payload.token && payload.address && payload.expiresAt) {
    setSupabaseAuthToken(payload.token);
    return {
      token: payload.token,
      address: payload.address.toLowerCase(),
      expiresAt: payload.expiresAt,
    };
  }

  if (payload.email && payload.otp && payload.address) {
    const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    let verified = await authClient.auth.verifyOtp({
      email: payload.email,
      token: payload.otp,
      type: "magiclink",
    });
    if (verified.error) {
      verified = await authClient.auth.verifyOtp({
        email: payload.email,
        token: payload.otp,
        type: "email",
      });
    }
    if (verified.error || !verified.data.session) {
      throw new Error(verified.error?.message || "Could not open a wallet session.");
    }
    const session = verified.data.session;
    setSupabaseAuthToken(session.access_token);
    return {
      token: session.access_token,
      address: payload.address.toLowerCase(),
      expiresAt: session.expires_at ?? Math.floor(Date.now() / 1000) + 3600,
    };
  }

  throw new Error("Server returned an unsupported authentication response.");
}
