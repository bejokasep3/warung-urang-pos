"use client";

import {
  createContext, useContext, useEffect, useState, type ReactNode,
} from "react";
import { supabase } from "@/lib/supabase";

type Branch = { id: string; name: string; code: string };
type BranchCtx = {
  branches: Branch[];
  branchId: string | null;       // cabang yang sedang aktif (untuk scoping query/insert)
  setBranchId: (id: string) => void;
  isSuper: boolean;              // super-admin (bisa pindah cabang)
  ready: boolean;
  reloadBranches: () => Promise<void>;
};

const Ctx = createContext<BranchCtx | null>(null);
const STORAGE_KEY = "pos_selected_branch";

export function useBranch(): BranchCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useBranch dipakai di luar BranchProvider");
  return c;
}

export function BranchProvider({ children }: { children: ReactNode }) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchIdState] = useState<string | null>(null);
  const [isSuper, setIsSuper] = useState(false);
  const [ready, setReady] = useState(false);

  async function loadBranches() {
    const { data } = await supabase()
      .from("branches").select("id, name, code").eq("is_active", true).order("name");
    setBranches(data ?? []);
    return data ?? [];
  }

  useEffect(() => {
    (async () => {
      const sb = supabase();
      const { data: u } = await sb.auth.getUser();
      if (!u.user) { setReady(true); return; }
      const [{ data: profile }, list] = await Promise.all([
        sb.from("profiles").select("role, branch_id").eq("id", u.user.id).single(),
        loadBranches(),
      ]);
      const superAdmin = (profile?.role === "admin" || profile?.role === "owner") && profile?.branch_id == null;
      setIsSuper(superAdmin);
      if (superAdmin) {
        const saved = typeof window !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
        const valid = saved && list.some((b) => b.id === saved)
          ? saved
          : (list.find((b) => b.code === "utama")?.id ?? list[0]?.id ?? null);
        setBranchIdState(valid);
      } else {
        setBranchIdState(profile?.branch_id ?? null);
      }
      setReady(true);
    })();
  }, []);

  function setBranchId(id: string) {
    setBranchIdState(id);
    if (typeof window !== "undefined") localStorage.setItem(STORAGE_KEY, id);
  }

  return (
    <Ctx.Provider value={{ branches, branchId, setBranchId, isSuper, ready, reloadBranches: async () => { await loadBranches(); } }}>
      {children}
    </Ctx.Provider>
  );
}
