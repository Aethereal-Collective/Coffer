import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";

export interface CookiePrefs {
  necessary: true;
  functional: boolean;
  analytics: boolean;
  decidedAt: string;
}

const COOKIE_STORAGE_KEY = "coffer_cookie_prefs_v1";

export function loadCookiePrefs(): CookiePrefs | null {
  try {
    const raw = localStorage.getItem(COOKIE_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as CookiePrefs) : null;
  } catch {
    return null;
  }
}

interface CookieBannerProps {
  forceOpenModal: boolean;
  onCloseModal: () => void;
  onOpenPolicy: () => void;
}

export function CookieBanner({ forceOpenModal, onCloseModal, onOpenPolicy }: CookieBannerProps) {
  const [saved, setSaved] = useState<CookiePrefs | null>(() => loadCookiePrefs());
  const [showPrefs, setShowPrefs] = useState(false);
  const [functional, setFunctional] = useState<boolean>(saved?.functional ?? true);
  const [analytics, setAnalytics] = useState<boolean>(saved?.analytics ?? false);

  const modalVisible = showPrefs || forceOpenModal;

  function persist(next: { functional: boolean; analytics: boolean }) {
    const payload: CookiePrefs = {
      necessary: true,
      functional: next.functional,
      analytics: next.analytics,
      decidedAt: new Date().toISOString(),
    };
    localStorage.setItem(COOKIE_STORAGE_KEY, JSON.stringify(payload));
    setSaved(payload);
    setShowPrefs(false);
    onCloseModal();
  }

  return (
    <>
      {/* Bottom Cookie Consent Bar (shown until user chooses) */}
      <AnimatePresence>
        {!saved && !modalVisible && (
          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
            role="region"
            aria-label="Cookie consent"
            className="fixed bottom-4 left-1/2 z-[70] w-[min(94vw,760px)] -translate-x-1/2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5 text-[var(--fg)] shadow-2xl"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="text-xs leading-relaxed text-[var(--fg-body)]">
                We use essential local storage for your sign-in session and secret bid salts.{" "}
                <button
                  type="button"
                  onClick={onOpenPolicy}
                  className="font-semibold text-[var(--accent)] underline"
                >
                  Cookie Policy
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowPrefs(true)}
                  className="min-h-9 rounded-full border border-[var(--border)] px-3.5 py-1.5 text-xs font-semibold text-[var(--fg)] hover:bg-[var(--surface-subtle)]"
                >
                  Preferences
                </button>
                <button
                  type="button"
                  onClick={() => persist({ functional: false, analytics: false })}
                  className="min-h-9 rounded-full border border-[var(--border)] px-3.5 py-1.5 text-xs font-semibold text-[var(--fg)] hover:bg-[var(--surface-subtle)]"
                >
                  Essential only
                </button>
                <button
                  type="button"
                  onClick={() => persist({ functional: true, analytics: true })}
                  className="btn btn-primary py-1.5 px-4 text-xs"
                >
                  Accept all
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Granular Cookie Preferences Modal */}
      <AnimatePresence>
        {modalVisible && (
          <div
            className="fixed inset-0 z-[90] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cookie-prefs-title"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => {
                setShowPrefs(false);
                onCloseModal();
              }}
              className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            />
            <motion.div
              initial={{ opacity: 0, y: 16, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.98 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-[var(--fg)] shadow-2xl space-y-5"
            >
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                <h2 id="cookie-prefs-title" className="text-lg font-bold">
                  Cookie Preferences
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setShowPrefs(false);
                    onCloseModal();
                  }}
                  className="text-xs font-semibold text-[var(--muted)] hover:text-[var(--fg)]"
                >
                  Close
                </button>
              </div>

              <div className="space-y-4 text-sm">
                <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] pb-3">
                  <div>
                    <div className="font-semibold">Strictly Necessary</div>
                    <p className="text-xs text-[var(--muted)]">
                      Required for wallet sign-in sessions, theme state, and local bid salt storage.
                    </p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-[var(--accent)] shrink-0">
                    Always on
                  </span>
                </div>

                <label className="flex items-start justify-between gap-4 border-b border-[var(--border)] pb-3 cursor-pointer">
                  <div>
                    <div className="font-semibold">Functional Preferences</div>
                    <p className="text-xs text-[var(--muted)]">
                      Remembers your tender filters and workspace layout preferences.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={functional}
                    onChange={(e) => setFunctional(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[var(--accent)]"
                  />
                </label>

                <label className="flex items-start justify-between gap-4 cursor-pointer">
                  <div>
                    <div className="font-semibold">Performance Analytics</div>
                    <p className="text-xs text-[var(--muted)]">
                      Optional anonymous usage metrics. Disabled by default.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={analytics}
                    onChange={(e) => setAnalytics(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => persist({ functional: false, analytics: false })}
                  className="min-h-9 rounded-full border border-[var(--border)] px-4 py-1.5 text-xs font-semibold"
                >
                  Reject optional
                </button>
                <button
                  type="button"
                  onClick={() => persist({ functional, analytics })}
                  className="btn btn-primary py-1.5 px-5 text-xs"
                >
                  Save preferences
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
