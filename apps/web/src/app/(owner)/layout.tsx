"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Store, LogOut } from "lucide-react";
import { APP_NAME } from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { Spinner } from "@/components/ui";

export default function OwnerLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState<string | null>(null);

  useEffect(() => {
    const sb = supabase();
    sb.auth.getUser().then(async ({ data }) => {
      if (!data.user) { router.replace("/login"); return; }
      const { data: profile } = await sb
        .from("profiles").select("display_name, role, is_active").eq("id", data.user.id).single();
      if (!profile || !profile.is_active) {
        await sb.auth.signOut();
        router.replace("/login");
        return;
      }
      if (profile.role === "admin") { router.replace("/dashboard"); return; }
      if (profile.role !== "owner") {
        await sb.auth.signOut();
        router.replace("/login");
        return;
      }
      setDisplayName(profile.display_name);
    });
  }, [router]);

  async function handleLogout() {
    await supabase().auth.signOut();
    router.replace("/login");
  }

  if (!displayName) {
    return <main className="flex flex-1 items-center justify-center"><Spinner /></main>;
  }

  return (
    <div className="flex min-h-screen flex-col bg-zinc-950 text-zinc-100">
      <header className="flex items-center justify-between border-b border-zinc-800 bg-zinc-950 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center bg-amber-500 text-zinc-950 shadow-lg shadow-amber-500/30">
            <Store size={16} />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="font-bold tracking-tight text-zinc-100">{APP_NAME}</span>
            <span className="text-[10px] font-semibold uppercase tracking-widest text-amber-400">Owner</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-zinc-400">{displayName}</span>
          <button
            onClick={handleLogout}
            className="flex items-center gap-1.5 px-2 py-1.5 text-xs font-medium text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <LogOut size={14} />
            Keluar
          </button>
        </div>
      </header>
      <main className="flex-1 p-4 md:p-6">{children}</main>
    </div>
  );
}
