# Deploy Coffer Web (Vercel)

The app is a Vite SPA in `web/` plus one serverless function at `web/api/coffer-auth.ts`.
Deploy with **Root Directory = `web`**.

## Prerequisites

1. A **valid** Supabase secret key. The current `web/.env` key returns `401`; get a fresh one from:
   Supabase Dashboard → Project Settings → API Keys → **Secret key** (or legacy `service_role` JWT).
2. The Supabase migrations applied (already done): `schema.sql`, `20261210_jwt_wallet_rls.sql`, `20261212_auth_nonces.sql`.

## Option A — Vercel dashboard (fastest, no CLI)

1. Open https://vercel.com/new and import `https://github.com/Aethereal-Collective/Coffer`.
2. Set **Root Directory** to `web`.
3. Framework Preset: **Vite** (auto-detected). Build Command `npm run build`, Output `dist`.
4. Add Environment Variables (Production + Preview):

| Name | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | `https://jnpohrhtivphizlomees.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | `sb_publishable_ABmzHmrMr0GjWe-_9587AA_vHOK2LON` |
| `SUPABASE_URL` | `https://jnpohrhtivphizlomees.supabase.co` |
| `SUPABASE_SECRET_KEY` | **paste the new, valid secret key** |
| `APP_ORIGIN` | `https://<your-project>.vercel.app` |

Do **not** add `SUPABASE_DB_PASSWORD` or `SUPABASE_DB_URL` to Vercel.

5. Deploy. After the first deploy, set `APP_ORIGIN` to the exact production URL and redeploy.

## Option B — Vercel CLI

Requires a Vercel token from https://vercel.com/account/tokens.

```powershell
cd D:\Project\silenttender\web
$env:VERCEL_TOKEN="<token>"
npx --yes vercel@latest link --yes
# add env values (run each once, choose Production + Preview)
"https://jnpohrhtivphizlomees.supabase.co" | npx --yes vercel@latest env add VITE_SUPABASE_URL production
"sb_publishable_ABmzHmrMr0GjWe-_9587AA_vHOK2LON" | npx --yes vercel@latest env add VITE_SUPABASE_ANON_KEY production
"https://jnpohrhtivphizlomees.supabase.co" | npx --yes vercel@latest env add SUPABASE_URL production
"<valid-secret-key>" | npx --yes vercel@latest env add SUPABASE_SECRET_KEY production
# deploy
npx --yes vercel@latest --prod --yes
```

If `npx` fails with `ECOMPROMISED Lock compromised`, use a separate cache:

```powershell
$env:npm_config_cache="C:\Users\rezar\AppData\Local\Temp\opencode\npm-cache-vercel"
```

## Post-deploy verification

1. Open the production URL.
2. Landing page loads and the live on-chain tender panel reads RFP #1.
3. Click **Sign in** → wallet connects on Chain ID `44005`.
4. Create a tender; approve the transaction in the wallet.
5. Confirm the explorer receipt appears and the tender is listed.

If sign-in returns `401`:
- `SUPABASE_SECRET_KEY` is invalid or missing in Vercel.
- Re-check the key in Supabase Dashboard → API Keys.
- `APP_ORIGIN` must match the production origin exactly (scheme + host, no trailing slash).

## Notes

- The API function is at `/api/coffer-auth`; the `web/vercel.json` rewrite excludes `/api/*`.
- The browser bundle only contains `VITE_*` values. `SUPABASE_SECRET_KEY` stays server-side.
- Contract addresses are env-configurable; defaults point at the original testnet deployment.
