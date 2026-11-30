import { useEffect, useRef, useState } from "react";
import { X, Mail, Lock, User, Building2, ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { useNavigate } from "@tanstack/react-router";
import {
  loginUser,
  signupUser,
  requestPasswordReset,
  googleAuthUser,
  googleAuthConfigured,
} from "@/lib/auth";
import { GoogleAuthButton } from "./GoogleAuthButton";
import { trackAnalyticsEvent } from "@/lib/analytics";

export function AuthModal({
  open,
  mode,
  onClose,
  onSwitch,
}: {
  open: boolean;
  mode: "login" | "signup" | "forgot";
  onClose: () => void;
  onSwitch: (m: "login" | "signup" | "forgot") => void;
}) {
  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [googleLoading, setGoogleLoading] = useState(false);
  const previousTrackedMode = useRef<"login" | "signup" | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
  }, [open]);

  useEffect(() => {
    if (!open || mode === "forgot") {
      previousTrackedMode.current = null;
      return;
    }

    if (previousTrackedMode.current !== mode) {
      trackAnalyticsEvent(mode === "signup" ? "sign_up_start" : "login_start");
      previousTrackedMode.current = mode;
    }
  }, [open, mode]);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      if (mode === "login") {
        const res = await loginUser(email, password);
        if (res.success && res.user) {
          trackAnalyticsEvent("login");
          toast.success(`Accesso effettuato! Benvenuto ${res.user.fullName}`);
          onClose();
          navigate({ to: "/dashboard" });
        } else {
          toast.error(res.error || "Credenziali non valide.");
        }
      } else if (mode === "signup") {
        const res = await signupUser(email, password, fullName, companyName);
        if (res.success && res.verificationRequired) {
          trackAnalyticsEvent("sign_up");
          toast.success(
            res.message || "Controlla la tua email per verificare l'account prima di accedere.",
          );
          onClose();
          onSwitch("login");
        } else if (res.success && res.user) {
          trackAnalyticsEvent("sign_up");
          toast.success("Account registrato.");
          onClose();
          navigate({ to: "/dashboard" });
        } else {
          toast.error(res.error || "Errore durante la registrazione.");
        }
      } else if (mode === "forgot") {
        const res = await requestPasswordReset(email);
        if (res.success) {
          toast.success(res.message);
          onSwitch("login");
        } else {
          toast.error(res.error || "Impossibile inviare la richiesta di reset.");
        }
      }
    } catch {
      toast.error("Si è verificato un errore di connessione.");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleCredential = async (credential: string) => {
    if (googleLoading || mode === "forgot") return;
    if (mode === "signup" && companyName.trim().length < 2) {
      toast.error("Inserisci il nome dell'azienda per registrarti con Google.");
      return;
    }

    const intent = mode === "signup" ? "signup" : "login";
    setGoogleLoading(true);
    try {
      const res = await googleAuthUser(
        credential,
        intent,
        intent === "signup" ? companyName.trim() : undefined,
      );
      if (res.success && res.user) {
        trackAnalyticsEvent(intent === "signup" ? "sign_up" : "login");
        toast.success(
          intent === "signup"
            ? "Registrazione con Google completata."
            : "Accesso con Google completato.",
        );
        onClose();
        navigate({ to: "/dashboard" });
      } else {
        toast.error(res.error || "Autenticazione Google non riuscita.");
      }
    } catch {
      toast.error("Errore di rete durante l'autenticazione Google.");
    } finally {
      setGoogleLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto overscroll-contain p-3 sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-md" onClick={onClose} />
      <div className="relative my-auto max-h-[calc(100dvh-1.5rem)] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl glass-dark p-5 text-white animate-in fade-in slide-in-from-bottom-4 duration-300 sm:max-h-[calc(100dvh-2rem)] sm:p-8">
        <button
          onClick={onClose}
          aria-label="Chiudi"
          className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-lg text-white/60 hover:text-white hover:bg-white/5"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 className="text-2xl font-semibold tracking-tight">
          {mode === "signup"
            ? "Prova Rapportini gratis"
            : mode === "forgot"
              ? "Recupera Password"
              : "Bentornato"}
        </h2>
        <p className="mt-1 text-sm text-white/60">
          {mode === "signup"
            ? "30 giorni gratuiti. Registrati con email o Google."
            : mode === "forgot"
              ? "Inserisci la tua email per ricevere le istruzioni di reimpostazione."
              : "Accedi con le tue credenziali aziendali."}
        </p>

        <form onSubmit={submit} className="space-y-4 mt-6">
          {mode === "signup" && (
            <label className="block">
              <span className="sr-only">Nome e Cognome</span>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40" />
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Nome e cognome"
                  className="w-full h-11 rounded-xl bg-white/5 border border-white/10 pl-10 pr-3 text-sm text-white placeholder:text-white/40 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
            </label>
          )}
          {mode === "signup" && (
            <label className="block">
              <span className="sr-only">Nome azienda</span>
              <div className="relative">
                <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40" />
                <input
                  required
                  minLength={2}
                  maxLength={100}
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Nome azienda"
                  className="w-full h-11 rounded-xl bg-white/5 border border-white/10 pl-10 pr-3 text-sm text-white placeholder:text-white/40 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
            </label>
          )}

          <label className="block">
            <span className="sr-only">Email</span>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="email@azienda.it"
                className="w-full h-11 rounded-xl bg-white/5 border border-white/10 pl-10 pr-3 text-sm text-white placeholder:text-white/40 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          </label>

          {mode !== "forgot" && (
            <div>
              <label className="block">
                <span className="sr-only">Password</span>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    className="w-full h-11 rounded-xl bg-white/5 border border-white/10 pl-10 pr-3 text-sm text-white placeholder:text-white/40 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                  />
                </div>
              </label>
              {mode === "login" && (
                <div className="flex justify-end mt-1.5">
                  <button
                    type="button"
                    onClick={() => onSwitch("forgot")}
                    className="text-xs text-white/60 hover:text-white transition"
                  >
                    Password dimenticata?
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            disabled={loading || googleLoading}
            className="w-full h-11 rounded-xl bg-primary text-white font-medium btn-glow hover:bg-primary/90 active:scale-[0.98] transition disabled:opacity-60"
          >
            {loading
              ? "Attendere..."
              : mode === "signup"
                ? "Registrati & Invia Email Conferma"
                : mode === "forgot"
                  ? "Invia Istruzioni di Reset"
                  : "Accedi"}
          </button>
        </form>

        {mode !== "forgot" && googleAuthConfigured && (
          <div className="mt-5">
            <div className="flex items-center gap-3 text-xs text-white/40">
              <span className="h-px flex-1 bg-white/10" />
              oppure continua con
              <span className="h-px flex-1 bg-white/10" />
            </div>
            {mode === "login" || companyName.trim().length >= 2 ? (
              <GoogleAuthButton mode={mode} onCredential={handleGoogleCredential} />
            ) : (
              <p className="mt-3 text-center text-xs text-white/50">
                Inserisci il nome dell'azienda per registrarti con Google.
              </p>
            )}
            {googleLoading && (
              <p role="status" className="mt-2 text-center text-xs text-white/60">
                Autenticazione Google in corso…
              </p>
            )}
          </div>
        )}

        {mode === "forgot" ? (
          <p className="mt-5 text-center text-sm text-white/60">
            <button
              type="button"
              className="inline-flex items-center gap-1 text-white hover:underline font-medium"
              onClick={() => onSwitch("login")}
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Torna al Login
            </button>
          </p>
        ) : (
          <p className="mt-5 text-center text-sm text-white/60">
            {mode === "signup" ? "Hai già un account?" : "Non hai un account?"}{" "}
            <button
              type="button"
              className="text-white hover:underline font-medium"
              onClick={() => onSwitch(mode === "signup" ? "login" : "signup")}
            >
              {mode === "signup" ? "Accedi" : "Prova gratis"}
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
