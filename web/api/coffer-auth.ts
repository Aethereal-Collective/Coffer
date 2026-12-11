import { verifyWalletLogin } from "../server/cofferAuth";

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
