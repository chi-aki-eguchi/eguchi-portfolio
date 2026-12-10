import { useState, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import {
  AdminLanguageProvider,
  AdminLanguageToggle,
  useAdminI18n,
} from "./admin-i18n";
import { useAdminType } from "../components/admin-book/admin-type";

export default function AdminLoginPage() {
  return (
    <AdminLanguageProvider>
      <AdminLoginContent />
    </AdminLanguageProvider>
  );
}

function AdminLoginContent() {
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  const { language, t } = useAdminI18n();
  useAdminType();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  // Focus the password field on mount. Done imperatively (not the autoFocus
  // attribute) since it's a dedicated full-page login — the focus is expected
  // and the declarative attribute is flagged by jsx-a11y for general use.
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const login = useMutation({
    mutationFn: async (pw: string) => {
      const res = await api.admin.login.$post({ json: { password: pw } });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        if (language === "ja") {
          throw new Error(body?.error || t.login.incorrectPassword);
        }
        if (res.status === 429) throw new Error(t.login.tooManyAttempts);
        if (res.status >= 500) throw new Error(t.login.unavailable);
        throw new Error(t.login.incorrectPassword);
      }
      return res.json();
    },
    onSuccess: () => {
      qc.setQueryData(["admin-me"], { authenticated: true });
      void qc.invalidateQueries({ queryKey: ["admin-me"] });
      navigate("/admin");
    },
    onError: (e: Error) =>
      setError(e.message || t.login.incorrectPassword),
  });

  return (
    // The atelier's paper-and-ink front door. Deliberately NOT `.admin-atelier`
    // (smoke helpers use that class to detect the logged-in shell); shares the
    // same design tokens via `.admin-login` in styles.css instead, so it
    // follows light/dark like the public site it sits between.
    <div className="admin-login relative min-h-screen flex items-center justify-center px-4">
      <AdminLanguageToggle className="absolute right-5 top-5 text-[color:var(--foreground)]" />
      <div className="w-full max-w-sm">
        <p className="admin-login__eyebrow mb-3">
          {t.login.eyebrow}
        </p>
        <h1 className="admin-login__title mb-10">
          {t.login.title}
        </h1>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            login.mutate(password);
          }}
          className="flex flex-col gap-4"
        >
          <input
            ref={inputRef}
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setError("");
            }}
            placeholder={t.login.passwordPlaceholder}
            aria-label={t.login.passwordLabel}
            autoComplete="current-password"
            className="admin-login__input w-full py-3"
          />
          {error && (
            <p role="alert" className="admin-login__error text-xs">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={login.isPending}
            aria-busy={login.isPending || undefined}
            className="admin-login__submit disabled:opacity-50"
          >
            {login.isPending ? "..." : t.login.submit}
          </button>
        </form>
        <a className="inline-flex items-center min-h-11 mt-6 text-sm underline underline-offset-4 opacity-70" href="/">{language === "ja" ? "公開サイトへ" : "View website"}</a>
      </div>
    </div>
  );
}
