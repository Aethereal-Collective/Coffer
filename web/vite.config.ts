import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { IncomingMessage, ServerResponse } from "node:http";
import { verifyWalletLogin } from "./api/_lib/cofferAuth";

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 64 * 1024) reject(new Error("Payload too large."));
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "coffer-auth-dev",
        configureServer(server) {
          server.middlewares.use(
            "/api/coffer-auth",
            async (req: IncomingMessage, res: ServerResponse) => {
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
                const body = await readBody(req);
                const origin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
                const result = await verifyWalletLogin(JSON.parse(body), {
                  jwtSecret: env.SUPABASE_JWT_SECRET,
                  supabaseUrl: env.SUPABASE_URL ?? env.VITE_SUPABASE_URL,
                  supabaseSecretKey: env.SUPABASE_SECRET_KEY,
                  expectedOrigin: origin,
                });
                res.statusCode = 200;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify(result));
              } catch (error) {
                res.statusCode = 401;
                res.setHeader("Content-Type", "application/json");
                res.end(
                  JSON.stringify({
                    error: error instanceof Error ? error.message : "Wallet authentication failed.",
                  })
                );
              }
            }
          );
        },
      },
    ],
  };
});
