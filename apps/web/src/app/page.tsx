"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { Spinner } from "@/components/ui";

export default function Home() {
  const router = useRouter();

  useEffect(() => {
    (async () => {
      try {
        const sb = supabase();
        const { data: { user }, error: userError } = await sb.auth.getUser();
        if (userError || !user) {
          router.replace("/login");
          return;
        }
        const { data: profile, error: profError } = await sb
          .from("profiles")
          .select("role, is_active")
          .eq("id", user.id)
          .single();

        if (profError || !profile || !profile.is_active) {
          router.replace("/login");
          return;
        }
        router.replace(profile.role === "owner" ? "/owner" : "/dashboard");
      } catch {
        router.replace("/login");
      }
    })();
  }, [router]);

  return (
    <main className="min-h-screen flex flex-1 items-center justify-center bg-canvas">
      <div className="flex flex-col items-center gap-3">
        <Spinner />
        <p className="text-xs text-ink-muted font-medium">Memuat workspace...</p>
      </div>
    </main>
  );
}
