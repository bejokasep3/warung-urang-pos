"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { Spinner } from "@/components/ui";

export default function Home() {
  const router = useRouter();

  useEffect(() => {
    (async () => {
      const sb = supabase();
      const { data: { user } } = await sb.auth.getUser();
      if (!user) { router.replace("/login"); return; }
      const { data: profile } = await sb
        .from("profiles").select("role, is_active").eq("id", user.id).single();
      if (!profile || !profile.is_active) { router.replace("/login"); return; }
      router.replace(profile.role === "owner" ? "/owner" : "/dashboard");
    })();
  }, [router]);

  return (
    <main className="flex flex-1 items-center justify-center">
      <Spinner />
    </main>
  );
}
