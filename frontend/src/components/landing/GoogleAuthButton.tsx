import { useEffect, useRef, useState } from "react";

type GoogleCredentialResponse = { credential?: string };
type GoogleIdentityApi = {
  initialize: (options: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      theme: "outline";
      size: "large";
      text: "signin_with" | "signup_with";
      shape: "pill";
      width: number;
    },
  ) => void;
};

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleIdentityApi } };
  }
}

type GoogleAuthButtonProps = {
  mode: "login" | "signup";
  onCredential: (credential: string) => void;
};

export const googleAuthConfigured = Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim());

export function GoogleAuthButton({ mode, onCredential }: GoogleAuthButtonProps) {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();
  const containerRef = useRef<HTMLDivElement>(null);
  const onCredentialRef = useRef(onCredential);
  const [scriptReady, setScriptReady] = useState(false);
  const [scriptFailed, setScriptFailed] = useState(false);

  useEffect(() => {
    onCredentialRef.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    if (!clientId) return;

    let cancelled = false;
    const selector = 'script[data-google-identity-services="true"]';
    let script = document.querySelector<HTMLScriptElement>(selector);

    const handleLoad = () => {
      if (cancelled) return;
      if (window.google?.accounts?.id) {
        setScriptReady(true);
      } else {
        setScriptFailed(true);
      }
    };
    const handleError = () => {
      if (!cancelled) setScriptFailed(true);
    };

    if (window.google?.accounts?.id) {
      setScriptReady(true);
    } else {
      if (!script) {
        script = document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.defer = true;
        script.dataset.googleIdentityServices = "true";
        script.addEventListener("load", handleLoad);
        script.addEventListener("error", handleError);
        document.head.appendChild(script);
      } else {
        script.addEventListener("load", handleLoad);
        script.addEventListener("error", handleError);
      }
    }

    return () => {
      cancelled = true;
      script?.removeEventListener("load", handleLoad);
      script?.removeEventListener("error", handleError);
    };
  }, [clientId]);

  useEffect(() => {
    const googleId = window.google?.accounts?.id;
    const container = containerRef.current;
    if (!clientId || !scriptReady || !googleId || !container) return;

    container.replaceChildren();
    googleId.initialize({
      client_id: clientId,
      callback: (response) => {
        if (typeof response.credential === "string" && response.credential.length > 0) {
          onCredentialRef.current(response.credential);
        }
      },
    });
    googleId.renderButton(container, {
      theme: "outline",
      size: "large",
      text: mode === "signup" ? "signup_with" : "signin_with",
      shape: "pill",
      width: Math.max(220, Math.min(320, container.clientWidth || 280)),
    });
  }, [clientId, mode, scriptReady]);

  if (!clientId) return null;

  return (
    <div className="mt-4">
      <div ref={containerRef} className="flex min-h-10 justify-center" />
      {scriptFailed && (
        <p role="status" className="mt-2 text-center text-xs text-white/60">
          Accesso Google momentaneamente non disponibile. Riprova più tardi.
        </p>
      )}
    </div>
  );
}
