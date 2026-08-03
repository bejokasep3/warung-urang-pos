"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Store } from "lucide-react";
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
    <main className="flex flex-1 items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-blue-600 text-white shadow-lg shadow-blue-600/30">
            <Store size={24} />
          </div>
          <h1 className="text-xl font-bold tracking-tight">{APP_NAME}</h1>
          <p className="text-sm text-gray-600">Masuk sebagai admin / owner</p>
        </div>
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-lg border border-gray-200 bg-white p-6"
        >
          <Field label="Username">
            <Input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              autoCapitalize="none"
              autoCorrect="off"
              required
            />
          </Field>
          <Field label="PIN (6 digit)">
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
            />
          </Field>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <Button type="submit" disabled={loading} className="w-full">
            {loading ? "Memeriksa..." : "Masuk"}
          </Button>
        </form>
      </div>
    </main>
  );
}
