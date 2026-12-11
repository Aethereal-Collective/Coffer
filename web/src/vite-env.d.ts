/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  readonly VITE_AUTH_ENDPOINT?: string;
  readonly VITE_AEVUM_CHAIN_ID?: string;
  readonly VITE_AEVUM_RPC_URL?: string;
  readonly VITE_AEVUM_EXPLORER_URL?: string;
  readonly VITE_TUSD8_ADDRESS?: string;
  readonly VITE_SILENT_TENDER_ADDRESS?: string;
  readonly VITE_VENDOR_REGISTRY_ADDRESS?: string;
  readonly VITE_COMMIT_SECONDS?: string;
  readonly VITE_REVEAL_SECONDS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
