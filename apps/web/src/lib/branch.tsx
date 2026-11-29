"use client";

import {
  createContext, useContext, useEffect, useState, type ReactNode,
} from "react";
import { supabase } from "@/lib/supabase";

type Branch = { id: string; name: string; code: string };
type BranchCtx = {
  branches: Branch[];
  branchId: string | null;       // concrete active branch (for branch-scoped queries/inserts)
  setBranchId: (id: string) => void;
  viewAllBranches: boolean;      // super-admin toggle for Overview ("All Branches" vs selected branch)
  setViewAllBranches: (v: boolean) => void;
  isSuper: boolean;              // super-admin (can switch branches & view All Branches)
  ready: boolean;
  reloadBranches: () => Promise<void>;
};

const Ctx = createContext<BranchCtx | null>(null);
const STORAGE_KEY = "pos_selected_branch";
const ALL_BRANCHES_KEY = "pos_view_all_branches";

export function useBranch(): BranchCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useBranch dipakai di luar BranchProvider");
  return c;
}

export function BranchProvider({ children }: { children: ReactNode }) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchIdState] = useState<string | null>(null);
  const [viewAllBranches, setViewAllBranchesState] = useState(false);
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
        const savedAll = typeof window !== "undefined" ? localStorage.getItem(ALL_BRANCHES_KEY) : null;
        setViewAllBranchesState(savedAll === null ? true : savedAll === "true");
      } else {
        setBranchIdState(profile?.branch_id ?? null);
        setViewAllBranchesState(false);
      }
      setReady(true);
    })();
  }, []);

  function setBranchId(id: string) {
    setBranchIdState(id);
    if (typeof window !== "undefined") localStorage.setItem(STORAGE_KEY, id);
  }

  function setViewAllBranches(v: boolean) {
    setViewAllBranchesState(v);
    if (typeof window !== "undefined") localStorage.setItem(ALL_BRANCHES_KEY, String(v));
  }

  return (
    <Ctx.Provider
      value={{
        branches,
        branchId,
        setBranchId,
        viewAllBranches,
        setViewAllBranches,
        isSuper,
        ready,
        reloadBranches: async () => { await loadBranches(); },
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
