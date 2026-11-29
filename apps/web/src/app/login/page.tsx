"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Store, ShieldCheck, AlertCircle } from "lucide-react";
import { usernameToEmail, APP_NAME } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { Button, Input, Field } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);

    const sb = supabase();
    const { error: authError } = await sb.auth.signInWithPassword({
      email: usernameToEmail(username),
      password: pin,
    });
    if (authError) {
      setError("Username atau PIN salah");
      setLoading(false);
      return;
    }

    const { data: userData } = await sb.auth.getUser();
    const { data: profile } = await sb
      .from("profiles")
      .select("role, is_active")
      .eq("id", userData.user!.id)
      .single();

    if (!profile || !profile.is_active || (profile.role !== "admin" && profile.role !== "owner")) {
      await sb.auth.signOut();
      setError("Akun ini bukan admin/owner. Gunakan aplikasi staff untuk kasir.");
      setLoading(false);
      return;
    }

    router.replace(profile.role === "owner" ? "/owner" : "/dashboard");
  }

  return (
    <main className="min-h-screen flex flex-1 items-center justify-center p-4 bg-canvas selection:bg-target selection:text-ink">
      <div className="w-full max-w-sm space-y-6">
        {/* Branding header */}
        <div className="flex flex-col items-center text-center gap-2.5">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-ink text-white shadow-bento border border-white/10">
            <Store size={26} className="text-target" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink font-display">
              {APP_NAME}
            </h1>
            <p className="text-xs text-ink-muted mt-0.5">
              Admin & Owner Management Console
            </p>
          </div>
        </div>

        {/* Login form card */}
        <div className="bento-frosted p-6 rounded-bento space-y-4">
          <form onSubmit={handleSubmit} className="space-y-4">
            <Field label="Username">
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase())}
                placeholder="admin"
                autoCapitalize="none"
                autoCorrect="off"
                required
                className="bg-surface-subtle"
              />
            </Field>

            <Field label="PIN (6 Digit)">
              <Input
                type="password"
                inputMode="numeric"
                minLength={6}
                maxLength={6}
                pattern="\d{6}"
                title="PIN 6 digit angka"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                placeholder="••••••"
                required
                className="tracking-widest font-mono text-center text-base bg-surface-subtle"
              />
            </Field>

            {error && (
              <div className="rounded-xl bg-red-500/10 border border-red-500/20 p-3 text-xs text-red-600 flex items-center gap-2">
                <AlertCircle size={15} className="shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <Button
              type="submit"
              disabled={loading}
              className="w-full bg-ink hover:bg-black text-white font-bold py-2.5 rounded-xl shadow-xs transition-all"
            >
              {loading ? "Memverifikasi..." : "Masuk ke Sistem"}
            </Button>
          </form>

          <div className="pt-3 border-t border-border-hairline flex items-center justify-center gap-1.5 text-[11px] text-ink-muted">
            <ShieldCheck size={13} className="text-warung" />
            <span>Multi-store role-based access control</span>
          </div>
        </div>
      </div>
    </main>
  );
}
