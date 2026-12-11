import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FileText, Users, Shield, BookOpen, LogOut, Sun, Moon, UserCircle2 } from "lucide-react";
import { shortHex } from "./lib/chain";
import { fetchMandates, fetchProfile, type Mandate, type Profile } from "./lib/store";
import { setSupabaseAuthToken } from "./lib/supabase";
import { CofferMark } from "./components/CofferMark";
import { LandingPage } from "./components/LandingPage";
import { AuthScreen, type AuthSession } from "./components/AuthScreen";
import { LegalModal, type LegalDoc } from "./components/LegalModal";
import { CookieBanner } from "./components/CookieBanner";
import { TendersWorkspace } from "./components/TendersWorkspace";
import { VendorsDirectory } from "./components/VendorsDirectory";
import { MandatesVault } from "./components/MandatesVault";
import { AuditLedger } from "./components/AuditLedger";
import { ProfileView } from "./components/ProfileView";
import { Button } from "./components/ui/button";
import { Badge } from "./components/ui/badge";

type Route = "landing" | "login" | "app";
type NavPage = "tenders" | "vendors" | "mandates" | "ledger" | "profile";

const SESSION_KEY = "coffer_siwe_session_v1";
const EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(() => {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as AuthSession;
      if (parsed.method !== "siwe-wallet" || !parsed.token || !parsed.expiresAt) {
        localStorage.removeItem(SESSION_KEY);
        return null;
      }
      if (parsed.expiresAt * 1000 <= Date.now()) {
        localStorage.removeItem(SESSION_KEY);
        return null;
      }
      setSupabaseAuthToken(parsed.token);
      return parsed;
    } catch {
      return null;
    }
  });
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [mandates, setMandates] = useState<Mandate[]>([]);
  const [route, setRoute] = useState<Route>(() => (session ? "app" : "landing"));
  const [page, setPage] = useState<NavPage>("tenders");
  const [dark, setDark] = useState(true);
  const [legalDoc, setLegalDoc] = useState<LegalDoc>(null);
  const [cookieModalOpen, setCookieModalOpen] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const refreshAccountState = useCallback(async (wallet: string) => {
    try {
      const [p, m] = await Promise.all([fetchProfile(wallet), fetchMandates(wallet)]);
      if (!p) {
        setProfile(null);
        setProfileError("No on-chain-linked account found for this wallet. Complete sign-up to continue.");
      } else {
        setProfile(p);
        setProfileError(null);
        if (p.role === "vendor") {
          setPage((cur) => (cur === "mandates" ? "tenders" : cur));
        }
      }
      setMandates(m);
    } catch (err) {
      setProfile(null);
      setProfileError(err instanceof Error ? err.message : "Could not load your account.");
    }
  }, []);

  useEffect(() => {
    if (session?.address) {
      refreshAccountState(session.address).catch(() => {});
    }
  }, [session?.address, refreshAccountState]);

  function handleAuthenticated(nextSession: AuthSession, nextProfile: Profile) {
    setSupabaseAuthToken(nextSession.token);
    localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession));
    setSession(nextSession);
    setProfile(nextProfile);
    setProfileError(null);
    setPage("tenders");
    setRoute("app");
    fetchMandates(nextSession.address).then(setMandates).catch(() => {});
  }

  function handleSignOut() {
    setSupabaseAuthToken(null);
    localStorage.removeItem(SESSION_KEY);
    setSession(null);
    setProfile(null);
    setProfileError(null);
    setMandates([]);
    setPage("tenders");
    setRoute("landing");
  }

  const sharedModals = (
    <>
      <LegalModal
        doc={legalDoc}
        onClose={() => setLegalDoc(null)}
        onOpenCookiePrefs={() => setCookieModalOpen(true)}
      />
      <CookieBanner
        forceOpenModal={cookieModalOpen}
        onCloseModal={() => setCookieModalOpen(false)}
        onOpenPolicy={() => setLegalDoc("cookies")}
      />
    </>
  );

  if (route === "landing") {
    return (
      <>
        <LandingPage
          dark={dark}
          onToggleDark={() => setDark((d) => !d)}
          onSignIn={() => setRoute(session ? "app" : "login")}
          onOpenLegal={(doc) => setLegalDoc(doc)}
          onOpenCookiePrefs={() => setCookieModalOpen(true)}
        />
        {sharedModals}
      </>
    );
  }

  if (route === "login" || !session) {
    return (
      <>
        <AuthScreen
          onBack={() => setRoute("landing")}
          onAuthenticated={handleAuthenticated}
        />
        {sharedModals}
      </>
    );
  }

  if (!profile) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4 text-[var(--fg)]">
        <div className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <CofferMark className="mx-auto h-8 w-8 text-[var(--accent)]" />
          <div className="text-sm text-[var(--muted)]">
            {profileError ?? "Loading your account from the network..."}
          </div>
          <div className="flex justify-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => refreshAccountState(session.address).catch(() => {})}
            >
              Retry
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={handleSignOut}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const activeProfile: Profile = profile;

  // Strict RBAC Navigation: Spending Limits tab is NEVER shown to Vendor accounts
  const navItems: { id: NavPage; label: string; icon: typeof FileText }[] = [
    { id: "tenders", label: "Tenders", icon: FileText },
    { id: "vendors", label: "Vendors", icon: Users },
    ...(activeProfile.role !== "vendor"
      ? [{ id: "mandates" as NavPage, label: "Spending Limits", icon: Shield }]
      : []),
    { id: "ledger", label: "Activity", icon: BookOpen },
    { id: "profile", label: "Profile", icon: UserCircle2 },
  ];

  const roleLabel =
    activeProfile.role === "buyer"
      ? "Buyer"
      : activeProfile.role === "delegate"
      ? "Delegate"
      : activeProfile.vendor_handle
      ? `Vendor (@${activeProfile.vendor_handle})`
      : "Vendor";

  const initials = (activeProfile.organization || "CO")
    .split(" ")
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const pageTitleMap: Record<NavPage, string> = {
    tenders: "Tenders",
    vendors: "Vendors",
    mandates: "Spending Limits",
    ledger: "Activity",
    profile: "Profile",
  };

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden bg-[var(--bg)] text-[var(--fg)] flex flex-col lg:flex-row">
      {/* FIXED / STICKY SIDEBAR (NEVER scrolls away with main content) */}
      <aside className="border-b border-[var(--border)] bg-[var(--surface)] lg:w-64 lg:shrink-0 lg:h-screen lg:sticky lg:top-0 lg:border-b-0 lg:border-r flex flex-col justify-between z-20">
        <div>
          <div className="flex h-16 items-center justify-between px-5 border-b border-[var(--border)]">
            <button
              type="button"
              onClick={() => setRoute("landing")}
              className="flex items-center gap-2.5 text-[var(--accent)] cursor-pointer"
            >
              <CofferMark className="h-6 w-6" />
              <span className="text-lg font-bold tracking-tight text-[var(--fg)]">Coffer</span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setDark((d) => !d)}
              aria-label="Toggle color theme"
            >
              {dark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
            </Button>
          </div>

          <nav aria-label="Workspace navigation" className="flex gap-1 overflow-x-auto p-3 lg:flex-col">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`nav-${item.id}`}
                  onClick={() => setPage(item.id)}
                  className={`relative flex min-h-10 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? "text-[var(--accent)] font-semibold"
                      : "text-[var(--fg-body)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="sidebar-active-pill"
                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-lg bg-[var(--accent-soft)]"
                    />
                  )}
                  <Icon className="relative z-10 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Authenticated Account Footer */}
        <div className="border-t border-[var(--border)] p-4 space-y-3">
          <button
            type="button"
            onClick={() => setPage("profile")}
            className="w-full text-left rounded-xl bg-[var(--surface-subtle)]/80 hover:bg-[var(--surface-subtle)] px-3 py-2.5 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-xs font-bold text-[var(--accent-fg)]">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[var(--fg)] truncate">
                  {activeProfile.organization}
                </div>
                <div className="font-mono text-[11px] text-[var(--muted)] truncate">
                  {shortHex(activeProfile.wallet_address, 6, 4)}
                </div>
              </div>
            </div>
            <div className="mt-2">
              <Badge data-testid="active-role-badge" className="w-full justify-center">
                {roleLabel}
              </Badge>
            </div>
          </button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="signout-btn"
            onClick={handleSignOut}
            className="w-full"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign out
          </Button>
        </div>
      </aside>

      {/* INDEPENDENTLY SCROLLING MAIN PANE + STICKY TOP IDENTITY HEADER */}
      <div className="flex-1 min-w-0 flex flex-col lg:h-screen lg:overflow-hidden">
        <header className="sticky top-0 z-10 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-[var(--border)] bg-[var(--surface)]/85 px-4 sm:px-8 backdrop-blur-md">
          <div className="flex items-center gap-3 min-w-0">
            <div className="text-sm font-semibold text-[var(--fg)]">{pageTitleMap[page]}</div>
            <span className="hidden md:inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 font-mono text-[10px] text-[var(--muted)]">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]" />
              QDay Aevum &middot; 44005
            </span>
          </div>

          {/* Crystal-Clear Active Login Identity Pill (ALWAYS visible at top-right) */}
          <button
            type="button"
            data-testid="topbar-identity"
            onClick={() => setPage("profile")}
            className="inline-flex items-center gap-2.5 rounded-full border border-[var(--border)] bg-[var(--bg)] pl-1.5 pr-3.5 py-1 text-xs hover:border-[var(--accent)]/60 transition-colors cursor-pointer"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-[10px] font-bold text-[var(--accent-fg)]">
              {initials}
            </span>
            <span className="hidden sm:inline text-[var(--muted)]">Signed in as</span>
            <span className="font-semibold text-[var(--fg)]">{activeProfile.organization}</span>
            <Badge className="rounded-full">{roleLabel}</Badge>
          </button>
        </header>

        <main className="flex-1 overflow-y-auto">
          <div className="mx-auto max-w-5xl px-4 py-8 sm:px-8">
            <AnimatePresence mode="wait">
              <motion.div
                key={page}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: EASE }}
              >
                {page === "tenders" && (
                  <TendersWorkspace profile={activeProfile} mandates={mandates} />
                )}
                {page === "vendors" && (
                  <VendorsDirectory
                    profile={activeProfile}
                    onProfileUpdated={(next) => setProfile(next)}
                  />
                )}
                {page === "mandates" && (
                  <MandatesVault
                    profile={activeProfile}
                    mandates={mandates}
                    onRefresh={() => refreshAccountState(activeProfile.wallet_address)}
                  />
                )}
                {page === "ledger" && <AuditLedger walletAddress={activeProfile.wallet_address} />}
                {page === "profile" && (
                  <ProfileView
                    profile={activeProfile}
                    onProfileUpdated={(next) => setProfile(next)}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </div>
      {sharedModals}
    </div>
  );
}
