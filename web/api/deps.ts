import { isAddress } from "viem";
import { createClient } from "@supabase/supabase-js";

export default function handler(_req: any, res: any) {
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json");
  res.end(
    JSON.stringify({
      ok: true,
      node: process.version,
      viem: typeof isAddress,
      supabase: typeof createClient,
    })
  );
}
