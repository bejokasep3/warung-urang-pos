import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable,
  RefreshControl, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity,
  View, useWindowDimensions,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import {
  AlertCircle, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Check, ChevronRight,
  Clock, HelpCircle, Home, Layers, LayoutGrid, Minus, Package, Plus, PlusCircle,
  ReceiptText, RefreshCw, Search, Smartphone, Store, Ticket, Wallet, Wifi, X, Zap,
} from "lucide-react-native";
import {
  formatIDR, PAYMENT_METHODS, PAYMENT_METHOD_LABELS,
  type PaymentMethod, type Database,
} from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { colors, radii } from "@/lib/theme";
import { NumPad } from "@/components/numpad";

type Product = Database["public"]["Tables"]["products"]["Row"];
type ProductOption = Database["public"]["Tables"]["product_options"]["Row"];
type ProductFull = Product & { product_options: ProductOption[] };
type DepositSource = { id: string; name: string; balance: number };
type CashAccount = { segment: string; kind: string; balance: number };
type Shift = Database["public"]["Tables"]["shifts"]["Row"];
type FeeTier = { product_id: string; min_amount: number; max_amount: number | null; fee: number };

const CASH = "cash";
type CatalogTab = "all" | "digital" | "voucher";
type HistoryFilter = "all" | "manual" | "pending" | "voided";

type ShiftTx = {
  id: string;
  total: number;
  status: string;
  source: string;
  segment: string;
  payment_method: PaymentMethod;
  created_at: string;
  note: string | null;
  source_id: string | null;
  transaction_items: {
    product_id: string | null;
    product_name: string;
    qty: number;
    unit_price: number;
    unit_cost: number;
  }[];
};

type WalletBadgeMeta = {
  short: string;
  bg: string;
  fg: string;
};

type ProductIconKind =
  | "zap"
  | "tarik"
  | "transfer"
  | "topup"
  | "pulsa"
  | "data"
  | "voucher"
  | "package"
  | "layers";

type ProductVisualMeta = {
  icon: ProductIconKind;
  bg: string;
  fg: string;
};

function getWalletBadgeMeta(name: string): WalletBadgeMeta {
  const upper = name.toUpperCase();
  if (upper.includes("QR") || upper.includes("BISNIS")) {
    return { short: "QR", bg: colors.target, fg: colors.ink };
  }
  if (upper.includes("DANA")) {
    return { short: "DN", bg: colors.surfaceSubtle, fg: colors.ink };
  }
  if (upper.includes("SEABANK")) {
    return { short: "SB", bg: colors.konterSoft, fg: colors.konterInk };
  }
  if (upper.includes("GOPAY")) {
    return { short: "GP", bg: colors.warungSoft, fg: colors.warungInk };
  }
  if (upper.includes("OVO")) {
    return { short: "OV", bg: colors.targetSoft, fg: colors.targetInk };
  }
  return {
    short: name.replace(/\s+/g, "").slice(0, 2).toUpperCase() || "DM",
    bg: colors.heroSurfaceSubtle,
    fg: colors.surface,
  };
}

function getProductVisual(product: ProductFull): ProductVisualMeta {
  const name = product.name.toLowerCase();
  const cat = (product.category ?? "").toLowerCase();
  if (name.includes("pln") || name.includes("token") || name.includes("listrik") || cat.includes("token")) {
    return { icon: "zap", bg: colors.targetSoft, fg: colors.targetInk };
  }
  if (name.includes("tarik") || product.balance_effect === "credit") {
    return { icon: "tarik", bg: colors.konterSoft, fg: colors.konterInk };
  }
  if (name.includes("transfer") || name.includes("kirim") || cat.includes("transfer")) {
    return { icon: "transfer", bg: colors.surfaceSubtle, fg: colors.ink };
  }
  if (name.includes("top up") || name.includes("topup") || name.includes("isi")) {
    return { icon: "topup", bg: colors.warungSoft, fg: colors.warungInk };
  }
  if (name.includes("pulsa") || cat.includes("pulsa")) {
    return { icon: "pulsa", bg: colors.konterSoft, fg: colors.konterInk };
  }
  if (name.includes("data") || name.includes("kuota") || cat.includes("paket")) {
    return { icon: "data", bg: colors.warungSoft, fg: colors.warungInk };
  }
  if (product.type === "physical") {
    if (name.includes("voucher") || cat.includes("voucher")) {
      return { icon: "voucher", bg: colors.warungSoft, fg: colors.warungInk };
    }
    return { icon: "package", bg: colors.targetSoft, fg: colors.targetInk };
  }
  return { icon: "layers", bg: colors.surfaceSubtle, fg: colors.ink };
}

function ProductIcon({ kind, size, color }: { kind: ProductIconKind; size: number; color: string }) {
  switch (kind) {
    case "zap":
      return <Zap size={size} color={color} strokeWidth={2} />;
    case "tarik":
      return <ArrowDownLeft size={size} color={color} strokeWidth={2} />;
    case "transfer":
      return <ArrowUpRight size={size} color={color} strokeWidth={2} />;
    case "topup":
      return <PlusCircle size={size} color={color} strokeWidth={2} />;
    case "pulsa":
      return <Smartphone size={size} color={color} strokeWidth={2} />;
    case "data":
      return <Wifi size={size} color={color} strokeWidth={2} />;
    case "voucher":
      return <Ticket size={size} color={color} strokeWidth={2} />;
    case "package":
      return <Package size={size} color={color} strokeWidth={2} />;
    case "layers":
    default:
      return <Layers size={size} color={color} strokeWidth={2} />;
  }
}

function formatCompactMoney(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? "-" : "";
  if (abs >= 1_000_000) {
    return `${sign}Rp ${(abs / 1_000_000).toFixed(1).replace(/\.0$/, "")}jt`;
  }
  if (abs >= 1_000) {
    return `${sign}Rp ${(abs / 1_000).toFixed(0)}rb`;
  }
  return formatIDR(amount);
}

function formatElapsed(startedAt: string): string {
  const total = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const h = String(Math.floor(total / 3600)).padStart(2, "0");
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const s = String(total % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

export default function PosScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: viewportWidth } = useWindowDimensions();

  // Responsive metrics
  const isWide = viewportWidth >= 600;
  const contentMaxWidth = Math.min(viewportWidth, 680);
  const sheetMaxWidth = Math.min(viewportWidth, 560);
  const quickColumns = isWide ? 6 : 4;
  const quickTileWidth = Math.floor((contentMaxWidth - 66) / quickColumns);
  const voucherColumns = isWide ? 3 : 2;
  const voucherCardWidth = Math.floor((contentMaxWidth - 32 - 10 * (voucherColumns - 1) - 1) / voucherColumns);
  const catalogCardWidth = Math.floor((sheetMaxWidth - 40 - 8 * (voucherColumns - 1) - 1) / voucherColumns);
  const optionChipWidth = Math.floor((sheetMaxWidth - 40 - 16 - 1) / 3);
  const summaryTileWidth = Math.floor((sheetMaxWidth - 40 - 8 - 1) / 2);

  // Core shift & master data
  const [shift, setShift] = useState<Shift | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [products, setProducts] = useState<ProductFull[]>([]);
  const [sources, setSources] = useState<DepositSource[]>([]);
  const [cashAccounts, setCashAccounts] = useState<CashAccount[]>([]);
  const [feeTiers, setFeeTiers] = useState<FeeTier[]>([]);
  const [txs, setTxs] = useState<ShiftTx[]>([]);
  const [elapsed, setElapsed] = useState("00:00:00");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [syncError, setSyncError] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  // Full Catalog Spotlight Search Drawer ("Lihat semua" / center FAB)
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogTab, setCatalogTab] = useState<CatalogTab>("all");
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogCategory, setCatalogCategory] = useState<string | null>(null);

  // History Slide-Up Drawer + Detail/Edit/Void Sheet
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [walletFilterId, setWalletFilterId] = useState<string | null>(null);
  const [detailTx, setDetailTx] = useState<ShiftTx | null>(null);
  const [confirmVoid, setConfirmVoid] = useState(false);

  // Wallet & Shift Sheets
  const [walletsOpen, setWalletsOpen] = useState(false);
  const [activeWalletMenu, setActiveWalletMenu] = useState<DepositSource | null>(null);
  const [shiftSummaryOpen, setShiftSummaryOpen] = useState(false);

  // Quick Sale / Edit Transaction Sheet
  const [saleProduct, setSaleProduct] = useState<ProductFull | null>(null);
  const [qty, setQty] = useState(1);
  const [amountStr, setAmountStr] = useState("");
  const [costStr, setCostStr] = useState("");
  const [costInputActive, setCostInputActive] = useState(false);
  const [selectedSource, setSelectedSource] = useState<string | null>(null);
  const [selectedOption, setSelectedOption] = useState<ProductOption | null>(null);
  const [payment, setPayment] = useState<PaymentMethod>("cash");
  const [saving, setSaving] = useState(false);
  const [transferFeeStr, setTransferFeeStr] = useState("");
  const [feeInputActive, setFeeInputActive] = useState(false);
  const [editingTxId, setEditingTxId] = useState<string | null>(null);
  const [saleError, setSaleError] = useState("");

  // Assign Pending Webhook Sheet
  const [assignTx, setAssignTx] = useState<ShiftTx | null>(null);
  const [assignProductId, setAssignProductId] = useState<string | null>(null);
  const [assignOptionId, setAssignOptionId] = useState<string | null>(null);
  const [assignSaving, setAssignSaving] = useState(false);

  // Pindah / Mutasi Saldo Sheet
  const [mutationModalVisible, setMutationModalVisible] = useState(false);
  const [mutationType, setMutationType] = useState<"wallet" | "cash" | "brankas_to_laci">("wallet");
  const [mutFrom, setMutFrom] = useState<string | null>(null);
  const [mutTo, setMutTo] = useState<string | null>(null);
  const [mutSegment, setMutSegment] = useState<"konter" | "warung">("konter");
  const [mutAmount, setMutAmount] = useState("");
  const [mutFee, setMutFee] = useState("");
  const [mutNote, setMutNote] = useState("");
  const [mutationSaving, setMutationSaving] = useState(false);

  // Feedback toast
  const [feedback, setFeedback] = useState("");
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFeedback = useCallback((msg: string) => {
    setFeedback(msg);
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => setFeedback(""), 2600);
  }, []);

  const refreshLive = useCallback(async (shiftId: string, branchId: string | null) => {
    const [txRes, srcRes, cashRes] = await Promise.all([
      supabase
        .from("transactions")
        .select(
          "id, total, status, source, segment, payment_method, created_at, note, source_id, transaction_items(product_id, product_name, qty, unit_price, unit_cost)"
        )
        .eq("shift_id", shiftId)
        .order("created_at", { ascending: false })
        .limit(100),
      branchId
        ? supabase
            .from("deposit_sources")
            .select("id, name, balance")
            .eq("branch_id", branchId)
            .eq("is_active", true)
            .order("name")
        : supabase
            .from("deposit_sources")
            .select("id, name, balance")
            .eq("is_active", true)
            .order("name"),
      branchId
        ? supabase
            .from("cash_accounts")
            .select("segment, kind, balance")
            .eq("branch_id", branchId)
            .eq("is_active", true)
        : Promise.resolve({ data: [] as CashAccount[], error: null }),
    ]);

    const firstErr = txRes.error || srcRes.error || cashRes.error;
    if (firstErr) {
      setSyncError(firstErr.message);
      return false;
    }

    setSyncError("");
    setTxs((txRes.data as unknown as ShiftTx[]) ?? []);
    setSources(
      ((srcRes.data as Array<{ id: string; name: string; balance: number }>) ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        balance: Number(s.balance ?? 0),
      }))
    );
    setCashAccounts(
      ((cashRes.data as Array<{ segment: string; kind: string; balance: number }>) ?? []).map((c) => ({
        segment: c.segment,
        kind: c.kind,
        balance: Number(c.balance ?? 0),
      }))
    );
    return true;
  }, []);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setLoadError("");

    const { data: { user }, error: authErr } = await supabase.auth.getUser();
    if (authErr) {
      setLoadError(authErr.message);
      setLoading(false);
      return;
    }
    if (!user) {
      router.replace("/login");
      return;
    }

    const { data: activeShift, error: shiftErr } = await supabase
      .from("shifts")
      .select("*")
      .eq("staff_id", user.id)
      .eq("status", "active")
      .maybeSingle();

    if (shiftErr) {
      setLoadError(shiftErr.message);
      setLoading(false);
      return;
    }
    if (!activeShift) {
      router.replace("/attendance");
      return;
    }
    setShift(activeShift);

    const [profileRes, productsRes, tiersRes] = await Promise.all([
      supabase.from("profiles").select("display_name").eq("id", user.id).single(),
      supabase.from("products").select("*, product_options(*)").eq("is_active", true).order("name"),
      supabase.from("fee_tiers").select("product_id, min_amount, max_amount, fee"),
    ]);

    const dataErr = productsRes.error || tiersRes.error || profileRes.error;
    if (dataErr) {
      setLoadError(dataErr.message);
      setLoading(false);
      return;
    }

    setDisplayName(profileRes.data?.display_name ?? "");
    setProducts((productsRes.data as unknown as ProductFull[]) ?? []);
    setFeeTiers((tiersRes.data as FeeTier[]) ?? []);
    await refreshLive(activeShift.id, activeShift.branch_id);
    setLoading(false);
  }, [router, refreshLive]);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  // Live timer
  useEffect(() => {
    if (!shift) return;
    setElapsed(formatElapsed(shift.started_at));
    const t = setInterval(() => setElapsed(formatElapsed(shift.started_at)), 1000);
    return () => clearInterval(t);
  }, [shift]);

  // Branch-scoped Realtime sync + 30s fallback polling
  useEffect(() => {
    if (!shift) return;
    const poll = setInterval(() => {
      void refreshLive(shift.id, shift.branch_id);
    }, 30_000);

    const branchFilter = shift.branch_id ? `branch_id=eq.${shift.branch_id}` : undefined;
    const channel = supabase
      .channel(`pos_merchant_${shift.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "transactions", filter: branchFilter },
        () => {
          void refreshLive(shift.id, shift.branch_id);
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "deposit_sources", filter: branchFilter },
        () => {
          void refreshLive(shift.id, shift.branch_id);
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "cash_accounts", filter: branchFilter },
        () => {
          void refreshLive(shift.id, shift.branch_id);
        },
      )
      .subscribe();

    return () => {
      clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [shift, refreshLive]);

  const handleManualRefresh = useCallback(async () => {
    if (!shift) return;
    setRefreshing(true);
    await refreshLive(shift.id, shift.branch_id);
    setRefreshing(false);
  }, [shift, refreshLive]);

  // ── Derived Summaries & Splits ──
  const sourceMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sources) m.set(s.id, s.name);
    return m;
  }, [sources]);

  const totalWalletBalance = useMemo(
    () => sources.reduce((sum, s) => sum + s.balance, 0),
    [sources],
  );

  const laciKonter = useMemo(
    () => cashAccounts.find((c) => c.segment === "konter" && c.kind === "laci")?.balance ?? null,
    [cashAccounts],
  );

  const brankasKonter = useMemo(
    () => cashAccounts.find((c) => c.segment === "konter" && c.kind === "brankas")?.balance ?? null,
    [cashAccounts],
  );

  const laciWarung = useMemo(
    () => cashAccounts.find((c) => c.segment === "warung" && c.kind === "laci")?.balance ?? null,
    [cashAccounts],
  );

  const brankasWarung = useMemo(
    () => cashAccounts.find((c) => c.segment === "warung" && c.kind === "brankas")?.balance ?? null,
    [cashAccounts],
  );

  const qrisWarung = useMemo(
    () => cashAccounts.find((c) => c.segment === "warung" && c.kind === "qris")?.balance ?? null,
    [cashAccounts],
  );

  // Separate Digital vs Voucher / Fisik
  const digitalProducts = useMemo(
    () => products.filter((p) => p.type === "digital"),
    [products],
  );

  const voucherProducts = useMemo(
    () => products.filter((p) => p.type === "physical"),
    [products],
  );

  // Top 7 digital items for the 4x2 shortcut bento grid (8th slot is "Lihat semua")
  const quickDigitalSlots = useMemo(() => digitalProducts.slice(0, 7), [digitalProducts]);

  // Catalog spotlight modal filtered list
  const catalogBaseProducts = useMemo(() => {
    if (catalogTab === "digital") return digitalProducts;
    if (catalogTab === "voucher") return voucherProducts;
    return products;
  }, [catalogTab, digitalProducts, voucherProducts, products]);

  const catalogCategories = useMemo(
    () => [...new Set(catalogBaseProducts.map((p) => p.category).filter((c): c is string => !!c))].sort(),
    [catalogBaseProducts],
  );

  const catalogFilteredProducts = useMemo(
    () =>
      catalogBaseProducts.filter(
        (p) =>
          (!catalogCategory || p.category === catalogCategory) &&
          p.name.toLowerCase().includes(catalogSearch.toLowerCase()),
      ),
    [catalogBaseProducts, catalogCategory, catalogSearch],
  );

  const confirmedTxs = useMemo(() => txs.filter((t) => t.status === "confirmed"), [txs]);
  const pendingTxs = useMemo(() => txs.filter((t) => t.status === "pending_review"), [txs]);

  const shiftStats = useMemo(() => {
    let total = 0;
    let cashTotal = 0;
    let nonCashTotal = 0;
    let konterTotal = 0;
    let warungTotal = 0;

    for (const t of confirmedTxs) {
      const amt = Number(t.total);
      total += amt;
      if (t.payment_method === "cash") cashTotal += amt;
      else nonCashTotal += amt;
      if (t.segment === "warung") warungTotal += amt;
      else konterTotal += amt;
    }
    return { total, count: confirmedTxs.length, cashTotal, nonCashTotal, konterTotal, warungTotal };
  }, [confirmedTxs]);

  const filteredHistory = useMemo(() => {
    return txs.filter((t) => {
      if (walletFilterId && t.source_id !== walletFilterId) return false;
      if (historyFilter === "manual") return t.source === "manual" && t.status === "confirmed";
      if (historyFilter === "pending") return t.status === "pending_review";
      if (historyFilter === "voided") return t.status === "voided";
      return true;
    });
  }, [txs, walletFilterId, historyFilter]);

  const latestTx = pendingTxs[0] ?? txs[0] ?? null;

  // ── Sale / Edit / Assign / Mutation Helpers ──
  function calcFee(productId: string, amount: number): number {
    const candidates = feeTiers
      .filter((t) => t.product_id === productId
        && amount >= Number(t.min_amount)
        && (t.max_amount === null || amount <= Number(t.max_amount)))
      .sort((a, b) => Number(b.min_amount) - Number(a.min_amount));
    return candidates.length > 0 ? Number(candidates[0].fee) : 0;
  }

  function openSale(product: ProductFull, overrideSourceId?: string | null) {
    setCatalogOpen(false);
    setEditingTxId(null);
    setSaleProduct(product);
    setSaleError("");
    setQty(1);
    setAmountStr("");
    setCostStr("");
    setCostInputActive(false);
    setTransferFeeStr("");
    setFeeInputActive(false);
    setSelectedOption(null);
    setSelectedSource(overrideSourceId ?? product.deposit_source_id ?? null);
    setPayment("cash");
  }

  function startEditTx(tx: ShiftTx) {
    setDetailTx(null);
    setHistoryOpen(false);
    setEditingTxId(tx.id);
    setSaleError("");

    const item = tx.transaction_items[0];
    if (!item) {
      showFeedback("Gagal: Detail item transaksi tidak ditemukan");
      return;
    }

    const product = products.find((p) => p.name === item.product_name || p.id === item.product_id);
    if (!product) {
      showFeedback("Gagal: Produk tidak ditemukan atau sudah tidak aktif");
      return;
    }

    setSaleProduct(product);
    setPayment(tx.payment_method);
    setSelectedSource(tx.source_id);

    if (product.pricing_mode === "open_amount") {
      const fee = calcFee(product.id, Number(item.unit_price) - calcFee(product.id, Number(item.unit_price)));
      const p_amount = Number(item.unit_price) - fee;
      setAmountStr(String(p_amount));
      const transferFee = Math.max(0, Number(item.unit_cost) - p_amount);
      setTransferFeeStr(transferFee > 0 ? String(transferFee) : "");
      setFeeInputActive(false);
      setCostInputActive(false);
    } else if (product.pricing_mode === "preset") {
      const option = product.product_options.find((o) => Number(o.price) === Number(item.unit_price));
      setSelectedOption(option ?? null);
      setQty(1);
      setCostStr(option && Number(option.cost) === Number(item.unit_cost) ? "" : String(item.unit_cost));
      setCostInputActive(false);
    } else {
      setQty(Number(item.qty) || 1);
    }
  }

  function openAssignModal(tx: ShiftTx) {
    setDetailTx(null);
    setAssignTx(tx);
    const preferred = digitalProducts[0] ?? products[0] ?? null;
    setAssignProductId(preferred?.id ?? null);
    const firstOpt = preferred?.product_options?.find((o) => o.is_active) ?? null;
    setAssignOptionId(firstOpt?.id ?? null);
  }

  async function submitAssignPending() {
    if (!assignTx || !assignProductId || !shift || assignSaving) return;
    setAssignSaving(true);
    const selectedProd = products.find((p) => p.id === assignProductId);
    const args: { p_tx_id: string; p_product_id: string; p_qty?: number; p_option_id?: string } = {
      p_tx_id: assignTx.id,
      p_product_id: assignProductId,
      p_qty: 1,
    };
    if (selectedProd?.pricing_mode === "preset" && assignOptionId) {
      args.p_option_id = assignOptionId;
    }
    const { error } = await supabase.rpc("assign_pending_transaction", args);
    setAssignSaving(false);
    if (error) {
      showFeedback(`Gagal assign: ${error.message}`);
      return;
    }
    showFeedback("Webhook dikonfirmasi");
    setAssignTx(null);
    await refreshLive(shift.id, shift.branch_id);
  }

  function openMutationModal(
    preselectWalletId?: string,
    initialType: "wallet" | "cash" | "brankas_to_laci" = "wallet",
    initialSegment: "konter" | "warung" = "konter",
  ) {
    setWalletsOpen(false);
    setMutationType(initialType);
    setMutFrom(initialType === "cash" ? "laci" : (preselectWalletId ?? null));
    setMutTo(null);
    setMutSegment(initialSegment);
    setMutAmount("");
    setMutFee("");
    setMutNote("");
    setMutationSaving(false);
    setMutationModalVisible(true);
  }

  async function submitMutation() {
    if (mutationSaving) return;

    const amount = Number(mutAmount.replace(/\D/g, "")) || 0;
    const fee = Number(mutFee.replace(/\D/g, "")) || 0;

    if (amount <= 0) {
      showFeedback("Gagal: Nominal harus lebih dari 0");
      return;
    }

    if (mutationType === "brankas_to_laci") {
      setMutationSaving(true);
      const { error } = await supabase.rpc("staff_brankas_to_laci", {
        p_segment: mutSegment,
        p_amount: amount,
        p_note: mutNote.trim() || undefined,
      });
      setMutationSaving(false);
      if (error) {
        showFeedback(`Gagal: ${error.message}`);
        return;
      }
      const segLabel = mutSegment === "warung" ? "Warung" : "Konter";
      showFeedback(`Pindah Brankas ${segLabel} ke Laci ${formatIDR(amount)} dicatat`);
      setMutationModalVisible(false);
      if (shift) await refreshLive(shift.id, shift.branch_id);
      return;
    }

    if (!mutTo) {
      showFeedback("Gagal: Pilih dompet tujuan");
      return;
    }

    setMutationSaving(true);

    if (mutationType === "wallet") {
      if (!mutFrom) {
        showFeedback("Gagal: Pilih dompet asal");
        setMutationSaving(false);
        return;
      }
      if (mutFrom === mutTo) {
        showFeedback("Gagal: Dompet asal dan tujuan tidak boleh sama");
        setMutationSaving(false);
        return;
      }

      const { error } = await supabase.rpc("staff_transfer_deposit", {
        p_from_source_id: mutFrom,
        p_to_source_id: mutTo,
        p_amount: amount,
        p_fee: fee,
      });

      setMutationSaving(false);
      if (error) {
        showFeedback(`Gagal: ${error.message}`);
        return;
      }
      showFeedback("Pindah saldo dicatat");
    } else {
      if (!mutFrom || (mutFrom !== "laci" && mutFrom !== "brankas")) {
        showFeedback("Gagal: Pilih sumber kas");
        setMutationSaving(false);
        return;
      }

      const { error } = await supabase.rpc("staff_topup_deposit_from_cash", {
        p_to_source_id: mutTo,
        p_cash_kind: mutFrom,
        p_amount: amount,
        p_fee: fee,
      });

      setMutationSaving(false);
      if (error) {
        showFeedback(`Gagal: ${error.message}`);
        return;
      }
      showFeedback(`Top up dari ${mutFrom} dicatat`);
    }

    setMutationModalVisible(false);
    if (shift) await refreshLive(shift.id, shift.branch_id);
  }

  function appendDigit(value: string) {
    if (costInputActive) {
      setCostStr((prev) => {
        const next = (prev + value).replace(/^0+/, "");
        return next.length > 9 ? prev : next;
      });
    } else if (feeInputActive) {
      setTransferFeeStr((prev) => {
        const next = (prev + value).replace(/^0+/, "");
        return next.length > 9 ? prev : next;
      });
    } else {
      setAmountStr((prev) => {
        const next = (prev + value).replace(/^0+/, "");
        return next.length > 9 ? prev : next;
      });
    }
  }

  function deleteDigit() {
    if (costInputActive) {
      setCostStr((prev) => prev.slice(0, -1));
    } else if (feeInputActive) {
      setTransferFeeStr((prev) => prev.slice(0, -1));
    } else {
      setAmountStr((prev) => prev.slice(0, -1));
    }
  }

  const mode = saleProduct?.pricing_mode;
  const isOpenAmount = mode === "open_amount";
  const isPreset = mode === "preset";
  const isFixed = mode === "fixed";
  const isTarik = saleProduct?.balance_effect === "credit";
  const isTokenListrik = saleProduct?.category === "Token Listrik";

  const saleAmount = Number(amountStr.replace(/\D/g, "")) || 0;
  const saleFee = isOpenAmount && saleProduct ? calcFee(saleProduct.id, saleAmount) : 0;
  const saleTotal = isPreset
    ? Number(selectedOption?.price ?? 0)
    : isOpenAmount
      ? saleAmount + saleFee
      : Number(saleProduct?.price ?? 0) * qty;

  const saleCost = isPreset
    ? (costStr ? Number(costStr) : Number(selectedOption?.cost ?? 0))
    : 0;

  const canConfirm = !saving && (
    isPreset ? (!!selectedOption && !!selectedSource)
      : isOpenAmount ? (saleAmount > 0 && !!selectedSource)
        : true
  );

  async function confirmSale() {
    if (!saleProduct || !shift || !canConfirm) return;
    setSaving(true);

    const sourceId = selectedSource && selectedSource !== CASH ? selectedSource : null;
    let pay: PaymentMethod = payment;
    if (isTarik) pay = selectedSource === CASH ? "cash" : "transfer";
    else if (!isFixed) pay = "cash";

    const baseArgs: Database["public"]["Functions"]["create_sale"]["Args"] = {
      p_product_id: saleProduct.id,
      p_payment: pay,
    };
    if (sourceId) baseArgs.p_source_id = sourceId;
    if (isPreset && selectedOption) {
      baseArgs.p_option_id = selectedOption.id;
      baseArgs.p_qty = 1;
      if (costStr) baseArgs.p_cost = Number(costStr);
    } else if (isOpenAmount) {
      baseArgs.p_amount = saleAmount;
      if (transferFeeStr) {
        baseArgs.p_cost = saleAmount + Number(transferFeeStr);
      }
    } else {
      baseArgs.p_qty = qty;
    }

    const res = editingTxId
      ? await supabase.rpc("edit_sale", { ...baseArgs, p_tx_id: editingTxId })
      : await supabase.rpc("create_sale", baseArgs);

    const { error } = res;
    setSaving(false);
    if (error) {
      setSaleError(error.message);
      return;
    }
    setSaleError("");
    showFeedback(editingTxId ? "Transaksi diperbarui" : `${saleProduct.name} ${formatIDR(saleTotal)} tercatat`);
    setSaleProduct(null);
    setEditingTxId(null);
    await refreshLive(shift.id, shift.branch_id);
  }

  async function voidTx(tx: ShiftTx) {
    if (!shift) return;
    const { error } = await supabase.rpc("void_transaction", { p_tx_id: tx.id });
    if (error) {
      showFeedback(`Gagal void: ${error.message}`);
      return;
    }
    setDetailTx(null);
    setConfirmVoid(false);
    showFeedback("Transaksi di-void");
    await refreshLive(shift.id, shift.branch_id);
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <StatusBar style="dark" />
        <ActivityIndicator size="large" color={colors.warung} />
      </View>
    );
  }

  if (loadError || !shift) {
    return (
      <View style={styles.errorStateWrap}>
        <StatusBar style="dark" />
        <View style={styles.errorIconCircle}>
          <AlertCircle size={28} color={colors.konter} strokeWidth={2} />
        </View>
        <Text style={styles.errorTitle}>Gagal memuat data kasir</Text>
        <Text style={styles.errorSub}>
          {loadError || "Shift aktif tidak ditemukan. Periksa koneksi lalu coba lagi."}
        </Text>
        <TouchableOpacity
          style={styles.retryBtn}
          onPress={() => void loadInitialData()}
          accessibilityRole="button"
          accessibilityLabel="Coba muat ulang data kasir"
        >
          <RefreshCw size={16} color={colors.surface} strokeWidth={2} />
          <Text style={styles.retryBtnText}>Coba Lagi</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const assignSelectedProduct = products.find((p) => p.id === assignProductId) ?? null;

  return (
    <View style={styles.root}>
      <StatusBar style="light" />

      <ScrollView
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleManualRefresh}
            tintColor={colors.surface}
          />
        }
        contentContainerStyle={{ paddingBottom: 88 + Math.max(insets.bottom, 8) }}
      >
        {/* ════════════════════════════════════════════════════════════════════
            ZONE 1: Merchant Hero Header (Rapport Charcoal Anchor)
        ════════════════════════════════════════════════════════════════════ */}
        <View style={[styles.heroZone, { paddingTop: insets.top + 10 }]}>
          <View style={styles.heroGlow} />

          <View style={[styles.responsiveInner, { maxWidth: contentMaxWidth }]}>
            {/* Top Bar: Store/Cashier Pill + Shift Help Circle */}
            <View style={styles.heroTopRow}>
              <TouchableOpacity
                style={styles.storePill}
                onPress={() => setShiftSummaryOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={`Ringkasan shift ${displayName || "Kasir"}`}
              >
                <View style={styles.storeIconCircle}>
                  <Store size={13} color={colors.ink} strokeWidth={2.2} />
                </View>
                <Text style={styles.storePillText} numberOfLines={1}>
                  {displayName || "Kasir"} · {elapsed}
                </Text>
                <View style={styles.livePulseDot} />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.heroHelpCircle}
                onPress={() => setShiftSummaryOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Ringkasan Shift"
              >
                <HelpCircle size={18} color={colors.surface} strokeWidth={2} />
              </TouchableOpacity>
            </View>

            {/* Hero Balance + Pindah Tile */}
            <View style={styles.heroBalanceRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.heroBalanceLabel}>Total saldo dompet</Text>
                <Text style={styles.heroBalanceValue} numberOfLines={1} adjustsFontSizeToFit>
                  {formatIDR(totalWalletBalance)}
                </Text>
                <Text style={styles.heroOmsetSub}>
                  Omset shift {formatIDR(shiftStats.total)} · {shiftStats.count} transaksi
                </Text>
              </View>

              <TouchableOpacity
                style={styles.heroTransferTile}
                onPress={() => openMutationModal()}
                accessibilityRole="button"
                accessibilityLabel="Pindah saldo dompet"
              >
                <ArrowLeftRight size={18} color={colors.target} strokeWidth={2} />
                <Text style={styles.heroTransferLabel}>Pindah</Text>
              </TouchableOpacity>
            </View>

            {/* Latest Transaction / Pending Preview Card */}
            <TouchableOpacity
              style={styles.heroTxPreview}
              onPress={() => {
                setWalletFilterId(null);
                setHistoryFilter(pendingTxs.length > 0 ? "pending" : "all");
                setHistoryOpen(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Lihat riwayat transaksi terbaru"
            >
              <View style={{ flex: 1, gap: 4 }}>
                <View style={styles.heroTxPreviewTop}>
                  <View
                    style={[
                      styles.heroRpCircle,
                      { backgroundColor: pendingTxs.length > 0 ? colors.konter : colors.target },
                    ]}
                  >
                    <Text
                      style={[
                        styles.heroRpText,
                        { color: pendingTxs.length > 0 ? colors.surface : colors.ink },
                      ]}
                    >
                      Rp
                    </Text>
                  </View>
                  <Text style={styles.heroTxPreviewTitle} numberOfLines={1}>
                    {pendingTxs.length > 0
                      ? `${pendingTxs.length} webhook masuk perlu konfirmasi`
                      : latestTx
                        ? `Transaksi terakhir · ${new Date(latestTx.created_at).toLocaleTimeString("id-ID", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}`
                        : "Belum ada transaksi hari ini"}
                  </Text>
                </View>
                <Text style={styles.heroTxPreviewSub} numberOfLines={1}>
                  {latestTx
                    ? `${
                        latestTx.transaction_items[0]?.product_name ??
                        latestTx.note ??
                        "Transaksi"
                      } · ${formatIDR(Number(latestTx.total))}`
                    : "- -"}
                </Text>
              </View>
              <ChevronRight size={20} color={colors.heroTextMuted} strokeWidth={2} />
            </TouchableOpacity>

            {/* Horizontal Compact Live Wallet Pills (DANA, SeaBank, GoPay, DANA QR, Laci) */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.heroWalletsScroll}
            >
              {sources.map((w) => {
                const meta = getWalletBadgeMeta(w.name);
                return (
                  <TouchableOpacity
                    key={w.id}
                    style={styles.heroWalletPill}
                    hitSlop={{ top: 4, bottom: 4 }}
                    onPress={() => setActiveWalletMenu(w)}
                    accessibilityRole="button"
                    accessibilityLabel={`Dompet ${w.name}, saldo ${formatIDR(w.balance)}`}
                  >
                    <View style={[styles.heroWalletBadge, { backgroundColor: meta.bg }]}>
                      <Text style={[styles.heroWalletBadgeText, { color: meta.fg }]}>
                        {meta.short}
                      </Text>
                    </View>
                    <Text style={styles.heroWalletPillText}>
                      {w.name} · {formatCompactMoney(w.balance)}
                    </Text>
                    <ChevronRight size={13} color={colors.heroTextMuted} strokeWidth={2} />
                  </TouchableOpacity>
                );
              })}

              {laciKonter !== null && (
                <TouchableOpacity
                  style={styles.heroWalletPill}
                  hitSlop={{ top: 4, bottom: 4 }}
                  onPress={() => setShiftSummaryOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`Laci Kas Konter ${formatIDR(laciKonter)}`}
                >
                  <View style={[styles.heroWalletBadge, { backgroundColor: colors.targetSoft }]}>
                    <Text style={[styles.heroWalletBadgeText, { color: colors.targetInk }]}>LK</Text>
                  </View>
                  <Text style={styles.heroWalletPillText}>
                    Laci {formatCompactMoney(laciKonter)}
                  </Text>
                  <ChevronRight size={13} color={colors.heroTextMuted} strokeWidth={2} />
                </TouchableOpacity>
              )}
            </ScrollView>
          </View>
        </View>

        {/* ════════════════════════════════════════════════════════════════════
            ZONE 2: Rounded Lower Sheet Body (#FAF7F2 Warm Cream)
        ════════════════════════════════════════════════════════════════════ */}
        <View style={styles.lowerCanvas}>
          <View style={[styles.responsiveInner, { maxWidth: contentMaxWidth }]}>
            {feedback ? (
              <View style={styles.feedback}>
                <Check size={14} color={colors.surface} strokeWidth={2.5} />
                <Text style={styles.feedbackText}>{feedback}</Text>
              </View>
            ) : null}

            {syncError ? (
              <View style={styles.syncErrorBanner}>
                <AlertCircle size={16} color={colors.konterInk} strokeWidth={2} />
                <Text style={styles.syncErrorText} numberOfLines={2}>
                  Sinkronisasi terganggu: {syncError}
                </Text>
                <TouchableOpacity
                  style={styles.syncRetryPill}
                  onPress={() => void handleManualRefresh()}
                  accessibilityRole="button"
                  accessibilityLabel="Muat ulang saldo"
                >
                  <Text style={styles.syncRetryText}>Ulangi</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* 4-Column Quick Digital Action Bento Card */}
            <View style={styles.quickGridCard}>
              <View style={styles.quickGridHeader}>
                <Text style={styles.quickGridHeading}>Layanan Digital</Text>
                <TouchableOpacity
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  style={styles.inlineLinkBtn}
                  onPress={() => {
                    setCatalogTab("digital");
                    setCatalogCategory(null);
                    setCatalogSearch("");
                    setCatalogOpen(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Lihat semua layanan digital"
                >
                  <Text style={styles.quickGridLink}>Lihat semua</Text>
                  <ChevronRight size={15} color={colors.warung} strokeWidth={2} />
                </TouchableOpacity>
              </View>

              {digitalProducts.length === 0 ? (
                <View style={styles.emptyDigitalBox}>
                  <Text style={styles.emptyVoucherTitle}>Belum ada layanan digital aktif</Text>
                  <Text style={styles.emptyVoucherSub}>
                    Aktifkan produk digital dari panel admin atau tarik ke bawah untuk menyegarkan.
                  </Text>
                </View>
              ) : (
                <View style={styles.quickGridWrap}>
                  {quickDigitalSlots.map((prod) => {
                    const vis = getProductVisual(prod);
                    return (
                      <TouchableOpacity
                        key={prod.id}
                        style={[styles.quickTile, { width: quickTileWidth }]}
                        onPress={() => openSale(prod)}
                        accessibilityRole="button"
                        accessibilityLabel={`Jual ${prod.name}`}
                      >
                        <View style={[styles.quickTileIconBox, { backgroundColor: vis.bg }]}>
                          <ProductIcon kind={vis.icon} size={22} color={vis.fg} />
                        </View>
                        <Text style={styles.quickTileLabel} numberOfLines={2}>
                          {prod.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}

                  {/* 8th tile: Lihat semua */}
                  <TouchableOpacity
                    style={[styles.quickTile, { width: quickTileWidth }]}
                    onPress={() => {
                      setCatalogTab("digital");
                      setCatalogCategory(null);
                      setCatalogSearch("");
                      setCatalogOpen(true);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Buka semua layanan digital"
                  >
                    <View style={[styles.quickTileIconBox, { backgroundColor: colors.surfaceSubtle }]}>
                      <LayoutGrid size={22} color={colors.ink} strokeWidth={2} />
                    </View>
                    <Text style={styles.quickTileLabel} numberOfLines={2}>
                      Lihat semua
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>

            {/* Section 2: Voucher & Produk Fisik */}
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionHeading}>Voucher &amp; Produk Fisik</Text>
              <TouchableOpacity
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={styles.inlineLinkBtn}
                onPress={() => {
                  setCatalogTab("voucher");
                  setCatalogCategory(null);
                  setCatalogSearch("");
                  setCatalogOpen(true);
                }}
                accessibilityRole="button"
                accessibilityLabel="Cari voucher dan produk fisik"
              >
                <Text style={styles.sectionActionLink}>Cari ({voucherProducts.length})</Text>
                <ChevronRight size={15} color={colors.warung} strokeWidth={2} />
              </TouchableOpacity>
            </View>

            {voucherProducts.length === 0 ? (
              <View style={styles.emptyVoucherCard}>
                <Text style={styles.emptyVoucherTitle}>Belum ada produk voucher / fisik aktif</Text>
                <Text style={styles.emptyVoucherSub}>
                  Ketuk tombol + di bawah untuk membuka semua layanan digital yang tersedia.
                </Text>
              </View>
            ) : (
              <View style={styles.voucherGrid}>
                {voucherProducts.map((item) => {
                  const vis = getProductVisual(item);
                  const stock = item.stock_qty === null ? null : Number(item.stock_qty);
                  const outOfStock = stock !== null && stock <= 0;
                  const lowStock = stock !== null && stock <= 5;
                  return (
                    <TouchableOpacity
                      key={item.id}
                      style={[
                        styles.voucherCard,
                        { width: voucherCardWidth },
                        outOfStock && { opacity: 0.45 },
                      ]}
                      onPress={() => openSale(item)}
                      disabled={outOfStock}
                      accessibilityRole="button"
                      accessibilityLabel={`${item.name}, ${formatIDR(Number(item.price))}${outOfStock ? ", stok habis" : ""}`}
                    >
                      <View style={styles.voucherCardTop}>
                        <View style={[styles.voucherIconBox, { backgroundColor: vis.bg }]}>
                          <ProductIcon kind={vis.icon} size={16} color={vis.fg} />
                        </View>
                        <ChevronRight size={17} color={colors.inkMuted} strokeWidth={2} />
                      </View>

                      <Text style={styles.voucherTitle} numberOfLines={2}>
                        {item.name}
                      </Text>

                      <View style={styles.voucherMetaRow}>
                        <Text
                          style={[
                            styles.voucherPrice,
                            { color: item.type === "digital" ? colors.konter : colors.warung },
                          ]}
                        >
                          {formatIDR(Number(item.price))}
                        </Text>
                        {stock !== null && (
                          <Text
                            style={[
                              styles.voucherStock,
                              lowStock && { color: colors.konter },
                            ]}
                          >
                            {outOfStock ? "· Habis" : `· Stok ${stock}`}
                          </Text>
                        )}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>
        </View>
      </ScrollView>

      {/* ════════════════════════════════════════════════════════════════════════
          ZONE 3: Fixed 5-Slot Bottom Dock with Elevated Center Launcher
      ════════════════════════════════════════════════════════════════════════ */}
      <View style={[styles.bottomDock, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        <TouchableOpacity
          style={styles.dockItem}
          onPress={() => {
            setCatalogOpen(false);
            setHistoryOpen(false);
            setWalletsOpen(false);
          }}
          accessibilityRole="button"
          accessibilityState={{ selected: !catalogOpen && !historyOpen && !walletsOpen && !shiftSummaryOpen }}
          accessibilityLabel="Beranda"
        >
          <Home size={20} color={colors.ink} strokeWidth={2.2} />
          <Text style={[styles.dockLabel, { color: colors.ink, fontWeight: "800" }]}>Beranda</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.dockItem}
          onPress={() => {
            setWalletFilterId(null);
            setHistoryFilter(pendingTxs.length > 0 ? "pending" : "all");
            setHistoryOpen(true);
          }}
          accessibilityRole="button"
          accessibilityState={{ selected: historyOpen }}
          accessibilityLabel={`Riwayat transaksi${pendingTxs.length > 0 ? `, ${pendingTxs.length} pending` : ""}`}
        >
          <View style={{ position: "relative" }}>
            <ReceiptText
              size={20}
              color={historyOpen ? colors.ink : colors.inkMuted}
              strokeWidth={2}
            />
            {(pendingTxs.length > 0 || txs.length > 0) && (
              <View
                style={[
                  styles.dockBadge,
                  pendingTxs.length > 0 && { backgroundColor: colors.konter },
                ]}
              >
                <Text style={styles.dockBadgeText}>
                  {pendingTxs.length > 0 ? pendingTxs.length : txs.length}
                </Text>
              </View>
            )}
          </View>
          <Text style={[styles.dockLabel, historyOpen && { color: colors.ink, fontWeight: "800" }]}>
            Riwayat
          </Text>
        </TouchableOpacity>

        {/* Center Elevated Primary Action Button */}
        <View style={styles.dockCenterWrap}>
          <TouchableOpacity
            style={styles.dockCenterFab}
            onPress={() => {
              setCatalogTab("all");
              setCatalogCategory(null);
              setCatalogSearch("");
              setCatalogOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Cari dan catat transaksi baru"
          >
            <Plus size={26} color={colors.surface} strokeWidth={2.5} />
          </TouchableOpacity>
          <Text style={styles.dockCenterLabel}>Jual</Text>
        </View>

        <TouchableOpacity
          style={styles.dockItem}
          onPress={() => setWalletsOpen(true)}
          accessibilityRole="button"
          accessibilityState={{ selected: walletsOpen }}
          accessibilityLabel="Dompet digital dan kas"
        >
          <Wallet size={20} color={walletsOpen ? colors.ink : colors.inkMuted} strokeWidth={2} />
          <Text style={[styles.dockLabel, walletsOpen && { color: colors.ink, fontWeight: "800" }]}>
            Dompet
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.dockItem}
          onPress={() => setShiftSummaryOpen(true)}
          accessibilityRole="button"
          accessibilityState={{ selected: shiftSummaryOpen }}
          accessibilityLabel="Ringkasan shift"
        >
          <Clock
            size={20}
            color={shiftSummaryOpen ? colors.ink : colors.inkMuted}
            strokeWidth={2}
          />
          <Text
            style={[styles.dockLabel, shiftSummaryOpen && { color: colors.ink, fontWeight: "800" }]}
          >
            Shift
          </Text>
        </TouchableOpacity>
      </View>

      {/* ════════════════════════════════════════════════════════════════════════
          MODAL 1: Full Product Spotlight & Category Sheet ("Lihat semua" / Center FAB)
      ════════════════════════════════════════════════════════════════════════ */}
      <BottomSheetModal
        visible={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        maxWidth={sheetMaxWidth}
        sheetStyle={{ maxHeight: "90%", paddingBottom: Math.max(insets.bottom, 16) + 8 }}
      >
        <View style={styles.sheetHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.sheetTitle}>Semua Produk &amp; Layanan</Text>
            <Text style={styles.sheetSub}>Pilih layanan digital atau voucher fisik</Text>
          </View>
          <TouchableOpacity
            style={styles.sheetCloseCircle}
            onPress={() => setCatalogOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Tutup daftar produk"
          >
            <X size={18} color={colors.inkMuted} strokeWidth={2.2} />
          </TouchableOpacity>
        </View>

        <View style={styles.tabRow}>
          {(
            [
              { id: "all", label: `Semua (${products.length})` },
              { id: "digital", label: `Digital (${digitalProducts.length})` },
              { id: "voucher", label: `Voucher (${voucherProducts.length})` },
            ] as { id: CatalogTab; label: string }[]
          ).map((t) => (
            <TouchableOpacity
              key={t.id}
              style={[styles.tabBtn, catalogTab === t.id && styles.tabBtnActive]}
              onPress={() => {
                setCatalogTab(t.id);
                setCatalogCategory(null);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: catalogTab === t.id }}
            >
              <Text
                style={[styles.tabBtnText, catalogTab === t.id && styles.tabBtnTextActive]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {t.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.searchBoxRow}>
          <Search size={17} color={colors.inkMuted} strokeWidth={2} />
          <TextInput
            style={styles.searchInput}
            value={catalogSearch}
            onChangeText={setCatalogSearch}
            placeholder="Cari nama produk..."
            placeholderTextColor={colors.inkMuted}
          />
          {catalogSearch.length > 0 && (
            <TouchableOpacity
              style={styles.searchClearBtn}
              hitSlop={10}
              onPress={() => setCatalogSearch("")}
              accessibilityRole="button"
              accessibilityLabel="Hapus pencarian"
            >
              <X size={16} color={colors.inkMuted} strokeWidth={2} />
            </TouchableOpacity>
          )}
        </View>

        {catalogCategories.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0, flexShrink: 0 }}
            contentContainerStyle={{ gap: 6, alignItems: "center" }}
          >
            <Chip
              label="Semua"
              active={catalogCategory === null}
              onPress={() => setCatalogCategory(null)}
            />
            {catalogCategories.map((c) => (
              <Chip
                key={c}
                label={c}
                active={catalogCategory === c}
                onPress={() => setCatalogCategory(c)}
              />
            ))}
          </ScrollView>
        )}

        <FlatList
          key={`catalog-${voucherColumns}`}
          style={{ flexShrink: 1, minHeight: 140 }}
          data={catalogFilteredProducts}
          numColumns={voucherColumns}
          keyExtractor={(p) => p.id}
          columnWrapperStyle={{ gap: 8 }}
          contentContainerStyle={{ gap: 8, paddingBottom: 8 }}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={styles.empty}>Tidak ada produk ditemukan</Text>}
          renderItem={({ item }) => {
            const vis = getProductVisual(item);
            const stock = item.stock_qty === null ? null : Number(item.stock_qty);
            const outOfStock = stock !== null && stock <= 0;
            return (
              <TouchableOpacity
                style={[styles.catalogCard, { maxWidth: catalogCardWidth }, outOfStock && { opacity: 0.45 }]}
                onPress={() => openSale(item)}
                disabled={outOfStock}
                accessibilityRole="button"
                accessibilityLabel={item.name}
              >
                <View style={styles.voucherCardTop}>
                  <View style={[styles.voucherIconBox, { backgroundColor: vis.bg }]}>
                    <ProductIcon kind={vis.icon} size={16} color={vis.fg} />
                  </View>
                  {stock !== null && (
                    <Text style={[styles.voucherStock, stock <= 5 && { color: colors.konter }]}>
                      {outOfStock ? "Habis" : `Stok ${stock}`}
                    </Text>
                  )}
                </View>
                <Text style={styles.voucherTitle} numberOfLines={2}>{item.name}</Text>
                <Text
                  style={[
                    styles.voucherPrice,
                    { color: item.type === "digital" ? colors.konter : colors.warung },
                  ]}
                >
                  {item.pricing_mode === "open_amount"
                    ? "Nominal bebas"
                    : item.pricing_mode === "preset"
                      ? "Pilih nominal"
                      : formatIDR(Number(item.price))}
                </Text>
              </TouchableOpacity>
            );
          }}
        />
      </BottomSheetModal>

      {/* ════════════════════════════════════════════════════════════════════════
          MODAL 2: Live Wallets Hub ("Dompet" Tab)
      ════════════════════════════════════════════════════════════════════════ */}
      <BottomSheetModal
        visible={walletsOpen}
        onClose={() => setWalletsOpen(false)}
        maxWidth={sheetMaxWidth}
        sheetStyle={{ maxHeight: "84%", paddingBottom: Math.max(insets.bottom, 16) + 8 }}
      >
        <View style={styles.sheetHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.sheetTitle}>Dompet Digital &amp; Kas</Text>
            <Text style={styles.sheetSub}>Total likuiditas {formatIDR(totalWalletBalance)}</Text>
          </View>
          <TouchableOpacity
            style={styles.sheetCloseCircle}
            onPress={() => setWalletsOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Tutup daftar dompet"
          >
            <X size={18} color={colors.inkMuted} strokeWidth={2.2} />
          </TouchableOpacity>
        </View>

        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 8 }}>
          {sources.length === 0 ? (
            <Text style={styles.empty}>Belum ada dompet digital aktif</Text>
          ) : (
            sources.map((w) => {
              const meta = getWalletBadgeMeta(w.name);
              return (
                <TouchableOpacity
                  key={w.id}
                  style={styles.walletListRow}
                  onPress={() => {
                    setWalletsOpen(false);
                    setActiveWalletMenu(w);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${w.name}, saldo ${formatIDR(w.balance)}`}
                >
                  <View style={[styles.walletIconBoxLg, { backgroundColor: meta.bg }]}>
                    <Text style={[styles.walletIconTextLg, { color: meta.fg }]}>{meta.short}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.walletListName}>{w.name}</Text>
                    <Text style={styles.walletListSub}>Ketuk untuk jual / pindah saldo / riwayat</Text>
                  </View>
                  <Text style={styles.walletListBal}>{formatIDR(w.balance)}</Text>
                </TouchableOpacity>
              );
            })
          )}

          <View style={styles.detailCard}>
            <View style={styles.detailRow}>
              <Text style={styles.detailItemLabel}>Laci Kas Konter</Text>
              <Text style={styles.detailItemVal}>
                {laciKonter !== null ? formatIDR(laciKonter) : "-"}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailItemLabel}>Brankas Konter</Text>
              <Text style={styles.detailItemVal}>
                {brankasKonter !== null ? formatIDR(brankasKonter) : "-"}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailItemLabel}>Laci Kas Warung</Text>
              <Text style={styles.detailItemVal}>
                {laciWarung !== null ? formatIDR(laciWarung) : "-"}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailItemLabel}>Brankas Warung</Text>
              <Text style={styles.detailItemVal}>
                {brankasWarung !== null ? formatIDR(brankasWarung) : "-"}
              </Text>
            </View>
            {qrisWarung !== null && (
              <View style={styles.detailRow}>
                <Text style={styles.detailItemLabel}>QRIS Warung</Text>
                <Text style={styles.detailItemVal}>{formatIDR(qrisWarung)}</Text>
              </View>
            )}
          </View>
        </ScrollView>

        <View style={{ flexDirection: "row", gap: 10, flexShrink: 0 }}>
          <TouchableOpacity
            style={[styles.btnSecondary, { flex: 1 }]}
            onPress={() => openMutationModal(undefined, "brankas_to_laci", "konter")}
            accessibilityRole="button"
            accessibilityLabel="Pindah Brankas ke Laci"
          >
            <Text style={styles.btnSecondaryText}>Brankas ke Laci</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.btnPrimary, styles.btnPrimaryWithIcon, { flex: 1.2 }]}
            onPress={() => openMutationModal()}
            accessibilityRole="button"
            accessibilityLabel="Pindah atau mutasi saldo"
          >
            <ArrowLeftRight size={16} color={colors.surface} strokeWidth={2} />
            <Text style={styles.btnPrimaryText}>Pindah Saldo</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>

      {/* ════════════════════════════════════════════════════════════════════════
          MODAL 3: History Slide-Up Drawer (Tap Card -> Detail / Edit / Void)
      ════════════════════════════════════════════════════════════════════════ */}
      <BottomSheetModal
        visible={historyOpen}
        onClose={() => setHistoryOpen(false)}
        maxWidth={sheetMaxWidth}
        sheetStyle={{ maxHeight: "86%", paddingBottom: Math.max(insets.bottom, 16) + 8 }}
      >
        <View style={styles.sheetHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.sheetTitle}>Riwayat Shift Ini</Text>
            <Text style={styles.sheetSub}>Ketuk transaksi untuk lihat detail, Edit, atau Void</Text>
          </View>
          <TouchableOpacity
            style={styles.sheetCloseCircle}
            onPress={() => setHistoryOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Tutup riwayat transaksi"
          >
            <X size={18} color={colors.inkMuted} strokeWidth={2.2} />
          </TouchableOpacity>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0, flexShrink: 0 }}
          contentContainerStyle={{ gap: 6, alignItems: "center" }}
        >
          <Chip label={`Semua (${txs.length})`} active={historyFilter === "all"} onPress={() => setHistoryFilter("all")} />
          <Chip label="Manual" active={historyFilter === "manual"} onPress={() => setHistoryFilter("manual")} />
          <Chip
            label={pendingTxs.length > 0 ? `Pending (${pendingTxs.length})` : "Pending"}
            active={historyFilter === "pending"}
            onPress={() => setHistoryFilter("pending")}
          />
          <Chip label="Void" active={historyFilter === "voided"} onPress={() => setHistoryFilter("voided")} />
          {walletFilterId && (
            <TouchableOpacity
              style={styles.walletFilterChip}
              onPress={() => setWalletFilterId(null)}
              accessibilityRole="button"
              accessibilityLabel="Hapus filter dompet"
            >
              <Text style={styles.walletFilterChipText}>
                {sourceMap.get(walletFilterId) ?? "Dompet"}
              </Text>
              <X size={12} color={colors.targetInk} strokeWidth={2.4} />
            </TouchableOpacity>
          )}
        </ScrollView>

        <FlatList
          style={{ flexShrink: 1, minHeight: 140 }}
          data={filteredHistory}
          keyExtractor={(t) => t.id}
          contentContainerStyle={{ gap: 8, paddingBottom: 8 }}
          ListEmptyComponent={<Text style={styles.empty}>Belum ada transaksi pada filter ini</Text>}
          renderItem={({ item }) => {
            const isVoided = item.status === "voided";
            const isPending = item.status === "pending_review";
            const isWarung = item.segment === "warung";
            const walletLabel = item.source_id ? sourceMap.get(item.source_id) : null;

            return (
              <TouchableOpacity
                style={styles.txCard}
                onPress={() => {
                  setConfirmVoid(false);
                  setDetailTx(item);
                }}
                accessibilityRole="button"
                accessibilityLabel={`Transaksi ${formatIDR(Number(item.total))}`}
              >
                <View
                  style={[
                    styles.txSegDot,
                    { backgroundColor: isWarung ? colors.warung : colors.konter },
                  ]}
                />
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={styles.txName} numberOfLines={1}>
                    {item.transaction_items.length > 0
                      ? item.transaction_items
                          .map((i) => `${i.product_name}${Number(i.qty) > 1 ? ` ×${Number(i.qty)}` : ""}`)
                          .join(", ")
                      : item.note ?? "(webhook masuk)"}
                  </Text>
                  <View style={styles.txMetaRow}>
                    <Text style={styles.txMeta}>
                      {new Date(item.created_at).toLocaleTimeString("id-ID", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      {" · "}
                      {PAYMENT_METHOD_LABELS[item.payment_method]}
                    </Text>
                    {walletLabel && (
                      <View style={styles.tagWallet}>
                        <Text style={styles.tagWalletText}>{walletLabel}</Text>
                      </View>
                    )}
                    {item.source === "webhook" && (
                      <View style={styles.tagAuto}>
                        <Text style={styles.tagAutoText}>auto</Text>
                      </View>
                    )}
                    {isPending && (
                      <View style={styles.tagPending}>
                        <Text style={styles.tagPendingText}>pending</Text>
                      </View>
                    )}
                    {isVoided && (
                      <View style={styles.tagVoid}>
                        <Text style={styles.tagVoidText}>VOID</Text>
                      </View>
                    )}
                  </View>
                </View>

                <View style={{ alignItems: "flex-end", gap: 2 }}>
                  <Text style={[styles.txTotal, isVoided && styles.txVoided]}>
                    {formatIDR(Number(item.total))}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                    <Text style={styles.txChevron}>Detail</Text>
                    <ChevronRight size={12} color={colors.inkMuted} strokeWidth={2} />
                  </View>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      </BottomSheetModal>

      {/* ════════════════════════════════════════════════════════════════════════
          MODAL 4: Transaction Detail -> Edit / Assign / Safe Void Sheet
      ════════════════════════════════════════════════════════════════════════ */}
      <BottomSheetModal
        visible={detailTx !== null}
        onClose={() => {
          setDetailTx(null);
          setConfirmVoid(false);
        }}
        maxWidth={sheetMaxWidth}
        sheetStyle={{ maxHeight: "88%", paddingBottom: Math.max(insets.bottom, 16) + 8 }}
      >
        {detailTx && (() => {
          const isVoided = detailTx.status === "voided";
          const isPending = detailTx.status === "pending_review";
          const canEdit = detailTx.status === "confirmed" && detailTx.source === "manual";
          const walletLabel = detailTx.source_id ? sourceMap.get(detailTx.source_id) : "Tunai / Langsung";
          const totalCost = detailTx.transaction_items.reduce(
            (s, i) => s + Number(i.unit_cost) * Number(i.qty),
            0,
          );
          const profit = detailTx.transaction_items.reduce(
            (s, i) => s + (Number(i.unit_price) - Number(i.unit_cost)) * Number(i.qty),
            0,
          );

          return (
            <>
              <View style={styles.sheetHeaderRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.sheetTitle}>Detail Transaksi</Text>
                  <Text style={styles.sheetSub}>
                    {new Date(detailTx.created_at).toLocaleTimeString("id-ID", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    {" · "}
                    {detailTx.source === "webhook" ? "Webhook Auto" : "Input Manual"}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.sheetCloseCircle}
                  onPress={() => {
                    setDetailTx(null);
                    setConfirmVoid(false);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Tutup detail transaksi"
                >
                  <X size={18} color={colors.inkMuted} strokeWidth={2.2} />
                </TouchableOpacity>
              </View>

              <ScrollView
                style={{ flexShrink: 1 }}
                contentContainerStyle={{ gap: 12, paddingBottom: 4 }}
                showsVerticalScrollIndicator={false}
              >
                <View style={styles.detailHeroCard}>
                  <Text style={styles.detailTotal}>{formatIDR(Number(detailTx.total))}</Text>
                  <View style={styles.detailMetaPills}>
                    <View style={styles.detailPill}>
                      <Text style={styles.detailPillText}>
                        {PAYMENT_METHOD_LABELS[detailTx.payment_method]}
                      </Text>
                    </View>
                    <View style={styles.detailPill}>
                      <Text style={styles.detailPillText}>{walletLabel}</Text>
                    </View>
                    <View
                      style={[
                        styles.detailPill,
                        {
                          backgroundColor: isVoided
                            ? colors.neutralSoft
                            : isPending
                              ? colors.targetSoft
                              : colors.warungSoft,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.detailPillText,
                          {
                            color: isVoided
                              ? colors.inkMuted
                              : isPending
                                ? colors.targetInk
                                : colors.warungInk,
                          },
                        ]}
                      >
                        {detailTx.status.toUpperCase()}
                      </Text>
                    </View>
                  </View>
                </View>

                <View style={styles.detailCard}>
                  {detailTx.transaction_items.length > 0 ? (
                    detailTx.transaction_items.map((it, idx) => (
                      <View key={idx} style={styles.detailRow}>
                        <Text style={styles.detailItemLabel}>
                          {it.product_name} ×{Number(it.qty)}
                        </Text>
                        <Text style={styles.detailItemVal}>
                          {formatIDR(Number(it.unit_price) * Number(it.qty))}
                        </Text>
                      </View>
                    ))
                  ) : (
                    <Text style={styles.detailNote}>
                      {detailTx.note || "Menunggu pencocokan produk"}
                    </Text>
                  )}

                  {detailTx.transaction_items.length > 0 && (
                    <View style={styles.detailDivider}>
                      <View style={styles.detailRow}>
                        <Text style={styles.detailMutedLabel}>Modal</Text>
                        <Text style={styles.detailMutedVal}>{formatIDR(totalCost)}</Text>
                      </View>
                      <View style={styles.detailRow}>
                        <Text style={styles.detailMutedLabel}>Estimasi Laba</Text>
                        <Text style={[styles.detailItemVal, { color: colors.warung }]}>
                          +{formatIDR(profit)}
                        </Text>
                      </View>
                    </View>
                  )}
                </View>
              </ScrollView>

              {confirmVoid ? (
                <View style={[styles.voidConfirmBox, { flexShrink: 0 }]}>
                  <Text style={styles.voidConfirmTitle}>Batalkan (Void) transaksi ini?</Text>
                  <Text style={styles.voidConfirmSub}>
                    Saldo dompet / stok yang terpakai akan dikembalikan otomatis.
                  </Text>
                  <View style={{ flexDirection: "row", gap: 10, marginTop: 6 }}>
                    <TouchableOpacity
                      style={[styles.btnSecondary, { flex: 1 }]}
                      onPress={() => setConfirmVoid(false)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.btnSecondaryText}>Batal</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.btnDanger, { flex: 1 }]}
                      onPress={() => voidTx(detailTx)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.btnDangerText}>Ya, Void</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ) : (
                <View style={{ flexDirection: "row", gap: 10, flexShrink: 0 }}>
                  {canEdit && (
                    <TouchableOpacity
                      style={[styles.btnPrimary, { flex: 1 }]}
                      onPress={() => startEditTx(detailTx)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.btnPrimaryText}>Edit Transaksi</Text>
                    </TouchableOpacity>
                  )}
                  {isPending && (
                    <TouchableOpacity
                      style={[styles.btnPrimary, { flex: 1 }]}
                      onPress={() => openAssignModal(detailTx)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.btnPrimaryText}>Konfirmasi Produk</Text>
                    </TouchableOpacity>
                  )}
                  {!isVoided && (
                    <TouchableOpacity
                      style={[styles.btnDangerSoft, { flex: canEdit || isPending ? 0.7 : 1 }]}
                      onPress={() => setConfirmVoid(true)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.btnDangerSoftText}>Void</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </>
          );
        })()}
      </BottomSheetModal>

      {/* ════════════════════════════════════════════════════════════════════════
          MODAL 5: Interactive Wallet Action Sheet
      ════════════════════════════════════════════════════════════════════════ */}
      <BottomSheetModal
        visible={activeWalletMenu !== null}
        onClose={() => setActiveWalletMenu(null)}
        maxWidth={sheetMaxWidth}
        sheetStyle={{ maxHeight: "86%", paddingBottom: Math.max(insets.bottom, 16) + 8 }}
      >
        {activeWalletMenu && (() => {
          const meta = getWalletBadgeMeta(activeWalletMenu.name);
          return (
            <>
              <ScrollView
                style={{ flexShrink: 1 }}
                contentContainerStyle={{ gap: 12, paddingBottom: 4 }}
                showsVerticalScrollIndicator={false}
              >
                <View style={styles.walletModalHero}>
                  <View style={[styles.walletIconBoxLg, { backgroundColor: meta.bg }]}>
                    <Text style={[styles.walletIconTextLg, { color: meta.fg }]}>{meta.short}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.walletModalName}>{activeWalletMenu.name}</Text>
                    <Text style={styles.walletModalBal}>{formatIDR(activeWalletMenu.balance)}</Text>
                  </View>
                </View>

                <View style={{ gap: 8 }}>
                  <TouchableOpacity
                    style={styles.walletActionBtn}
                    onPress={() => {
                      const targetId = activeWalletMenu.id;
                      setActiveWalletMenu(null);
                      const linked = digitalProducts.find((p) => p.deposit_source_id === targetId);
                      if (linked) {
                        openSale(linked, targetId);
                      } else if (digitalProducts[0]) {
                        openSale(digitalProducts[0], targetId);
                      }
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.walletActionTitle}>Catat Transaksi dari {activeWalletMenu.name}</Text>
                    <Text style={styles.walletActionSub}>Otomatis pilih dompet ini sebagai sumber dana</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.walletActionBtn}
                    onPress={() => {
                      const wid = activeWalletMenu.id;
                      setActiveWalletMenu(null);
                      openMutationModal(wid);
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.walletActionTitle}>Pindah / Mutasi Saldo</Text>
                    <Text style={styles.walletActionSub}>Kirim ke dompet lain atau isi saldo dari kas</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.walletActionBtn}
                    onPress={() => {
                      const wid = activeWalletMenu.id;
                      setActiveWalletMenu(null);
                      setWalletFilterId(wid);
                      setHistoryFilter("all");
                      setHistoryOpen(true);
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.walletActionTitle}>Lihat Riwayat {activeWalletMenu.name}</Text>
                    <Text style={styles.walletActionSub}>Filter transaksi shift khusus dompet ini</Text>
                  </TouchableOpacity>
                </View>
              </ScrollView>

              <TouchableOpacity
                style={[styles.btnSecondary, { flexShrink: 0 }]}
                onPress={() => setActiveWalletMenu(null)}
                accessibilityRole="button"
              >
                <Text style={styles.btnSecondaryText}>Tutup</Text>
              </TouchableOpacity>
            </>
          );
        })()}
      </BottomSheetModal>

      {/* ════════════════════════════════════════════════════════════════════════
          MODAL 6: Shift Summary & Tutup Shift Sheet
      ════════════════════════════════════════════════════════════════════════ */}
      <BottomSheetModal
        visible={shiftSummaryOpen}
        onClose={() => setShiftSummaryOpen(false)}
        maxWidth={sheetMaxWidth}
        sheetStyle={{ maxHeight: "88%", paddingBottom: Math.max(insets.bottom, 16) + 8 }}
      >
        <View style={styles.sheetHeaderRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.sheetTitle}>Ringkasan Shift Aktif</Text>
            <Text style={styles.sheetSub}>{displayName} · berjalan {elapsed}</Text>
          </View>
          <TouchableOpacity
            style={styles.sheetCloseCircle}
            onPress={() => setShiftSummaryOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Tutup ringkasan shift"
          >
            <X size={18} color={colors.inkMuted} strokeWidth={2.2} />
          </TouchableOpacity>
        </View>

        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 12, paddingBottom: 4 }}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.summaryGrid}>
            <View style={[styles.summaryTile, { width: summaryTileWidth }]}>
              <Text style={styles.summaryTileLabel}>OMSET SHIFT</Text>
              <Text style={styles.summaryTileVal}>{formatIDR(shiftStats.total)}</Text>
              <Text style={styles.summaryTileSub}>{shiftStats.count} tx terkonfirmasi</Text>
            </View>
            <View style={[styles.summaryTile, { width: summaryTileWidth }]}>
              <Text style={styles.summaryTileLabel}>TOTAL DOMPET</Text>
              <Text style={[styles.summaryTileVal, { color: colors.warung }]}>
                {formatIDR(totalWalletBalance)}
              </Text>
              <Text style={styles.summaryTileSub}>{sources.length} dompet aktif</Text>
            </View>
            <View style={[styles.summaryTile, { width: summaryTileWidth }]}>
              <Text style={styles.summaryTileLabel}>TUNAI VS NON-TUNAI</Text>
              <Text style={styles.summaryTileVal}>{formatIDR(shiftStats.cashTotal)}</Text>
              <Text style={styles.summaryTileSub}>Non-tunai {formatIDR(shiftStats.nonCashTotal)}</Text>
            </View>
            <View style={[styles.summaryTile, { width: summaryTileWidth }]}>
              <Text style={styles.summaryTileLabel}>KONTER VS WARUNG</Text>
              <Text style={styles.summaryTileVal}>{formatIDR(shiftStats.konterTotal)}</Text>
              <Text style={styles.summaryTileSub}>Warung {formatIDR(shiftStats.warungTotal)}</Text>
            </View>
          </View>

          <View style={styles.detailCard}>
            <View style={styles.detailRow}>
              <Text style={styles.detailItemLabel}>Laci Kas Konter</Text>
              <Text style={styles.detailItemVal}>
                {laciKonter !== null ? formatIDR(laciKonter) : "-"}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailItemLabel}>Brankas Konter</Text>
              <Text style={styles.detailItemVal}>
                {brankasKonter !== null ? formatIDR(brankasKonter) : "-"}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailItemLabel}>Laci Kas Warung</Text>
              <Text style={styles.detailItemVal}>
                {laciWarung !== null ? formatIDR(laciWarung) : "-"}
              </Text>
            </View>
            <View style={styles.detailRow}>
              <Text style={styles.detailItemLabel}>Brankas Warung</Text>
              <Text style={styles.detailItemVal}>
                {brankasWarung !== null ? formatIDR(brankasWarung) : "-"}
              </Text>
            </View>
            {qrisWarung !== null && (
              <View style={styles.detailRow}>
                <Text style={styles.detailItemLabel}>QRIS Warung</Text>
                <Text style={styles.detailItemVal}>{formatIDR(qrisWarung)}</Text>
              </View>
            )}
          </View>
        </ScrollView>

        <View style={{ flexDirection: "row", gap: 10, flexShrink: 0 }}>
          <TouchableOpacity
            style={[styles.btnSecondary, { flex: 1 }]}
            onPress={() => setShiftSummaryOpen(false)}
            accessibilityRole="button"
          >
            <Text style={styles.btnSecondaryText}>Kembali</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.btnDanger, { flex: 1 }]}
            onPress={() => {
              setShiftSummaryOpen(false);
              router.push("/end-shift");
            }}
            accessibilityRole="button"
          >
            <Text style={styles.btnDangerText}>Tutup Shift</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>

      {/* ════════════════════════════════════════════════════════════════════════
          MODAL 7: Quick Sale / Edit Sale Sheet
      ════════════════════════════════════════════════════════════════════════ */}
      <BottomSheetModal
        visible={saleProduct !== null}
        onClose={() => {
          setSaleProduct(null);
          setEditingTxId(null);
          setSaleError("");
        }}
        maxWidth={sheetMaxWidth}
        sheetStyle={{ maxHeight: "92%", paddingBottom: Math.max(insets.bottom, 16) + 6 }}
      >
        <View style={styles.sheetHeaderRow}>
          <Text style={[styles.sheetTitle, { flex: 1 }]}>
            {editingTxId ? "Edit: " : ""}{saleProduct?.name}
          </Text>
          <TouchableOpacity
            style={styles.sheetCloseCircle}
            onPress={() => {
              setSaleProduct(null);
              setEditingTxId(null);
              setSaleError("");
            }}
            accessibilityRole="button"
            accessibilityLabel="Tutup panel transaksi"
          >
            <X size={18} color={colors.inkMuted} strokeWidth={2.2} />
          </TouchableOpacity>
        </View>

        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 12, paddingBottom: 4 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {isPreset ? (
            <>
              <View style={styles.optionGrid}>
                {(saleProduct?.product_options ?? [])
                  .filter((o) => o.is_active)
                  .sort((a, b) => a.sort - b.sort)
                  .map((o) => {
                    const active = selectedOption?.id === o.id;
                    return (
                      <TouchableOpacity
                        key={o.id}
                        style={[
                          styles.optionChip,
                          { width: optionChipWidth },
                          active && styles.optionChipActive,
                        ]}
                        onPress={() => {
                          setSelectedOption(o);
                          setCostStr("");
                          setCostInputActive(false);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                      >
                        <Text style={[styles.optionLabel, active && styles.optionTextActive]}>{o.label}</Text>
                        <Text style={[styles.optionPrice, active && styles.optionTextActive]}>
                          {formatIDR(Number(o.price))}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
              </View>

              <Text style={styles.pickerLabel}>Sumber dana</Text>
              <View style={styles.payRow}>
                {sources.map((s) => {
                  const active = selectedSource === s.id;
                  return (
                    <TouchableOpacity
                      key={s.id}
                      style={[styles.sourceChip, active && styles.payChipActive]}
                      onPress={() => setSelectedSource(s.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.payChipText, active && styles.payChipTextActive]}>{s.name}</Text>
                      <Text style={[styles.sourceBalHint, active && { color: colors.heroTextMuted }]}>
                        {formatCompactMoney(s.balance)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {!isTokenListrik && (
                <View style={styles.costRow}>
                  <TouchableOpacity
                    style={[styles.costBox, costInputActive && styles.costBoxActive]}
                    onPress={() => setCostInputActive(true)}
                    accessibilityRole="button"
                  >
                    <Text style={styles.costBoxLabel}>MODAL (opsional)</Text>
                    <Text style={styles.costBoxValue}>
                      {costStr ? formatIDR(Number(costStr)) : selectedOption ? formatIDR(Number(selectedOption.cost)) : "-"}
                    </Text>
                    {costStr === "" && selectedOption && Number(selectedOption.cost) > 0 && (
                      <Text style={styles.costBoxHint}>dari data produk</Text>
                    )}
                  </TouchableOpacity>
                  {costStr !== "" && (
                    <TouchableOpacity
                      style={styles.costClear}
                      onPress={() => { setCostStr(""); setCostInputActive(false); }}
                      accessibilityRole="button"
                    >
                      <Text style={styles.costClearText}>reset</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
              {costInputActive && (
                <NumPad onDigit={appendDigit} onDelete={deleteDigit} />
              )}
              {selectedOption && (
                <View style={styles.profitBadgeRow}>
                  <Text style={styles.presetProfit}>
                    Laba: {formatIDR(Number(selectedOption.price) - saleCost)}
                  </Text>
                </View>
              )}
            </>
          ) : isOpenAmount ? (
            <>
              <TouchableOpacity
                style={[styles.amountDisplay, !feeInputActive && { borderColor: colors.konter }]}
                onPress={() => {
                  setFeeInputActive(false);
                  setCostInputActive(false);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.amountDisplayLabel}>Nominal transaksi</Text>
                <Text style={styles.amountDisplayValue}>{formatIDR(saleAmount)}</Text>
                <Text style={styles.amountDisplayFee}>Biaya admin + {formatIDR(saleFee)}</Text>
              </TouchableOpacity>

              <Text style={styles.pickerLabel}>{isTarik ? "Bayar ke" : "Sumber dana"}</Text>
              <View style={styles.payRow}>
                {isTarik && (
                  <TouchableOpacity
                    style={[styles.sourceChip, selectedSource === CASH && styles.payChipActive]}
                    onPress={() => setSelectedSource(CASH)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: selectedSource === CASH }}
                  >
                    <Text style={[styles.payChipText, selectedSource === CASH && styles.payChipTextActive]}>
                      Tunai
                    </Text>
                    <Text style={[styles.sourceBalHint, selectedSource === CASH && { color: colors.heroTextMuted }]}>
                      Laci kas
                    </Text>
                  </TouchableOpacity>
                )}
                {sources.map((s) => {
                  const active = selectedSource === s.id;
                  return (
                    <TouchableOpacity
                      key={s.id}
                      style={[styles.sourceChip, active && styles.payChipActive]}
                      onPress={() => setSelectedSource(s.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.payChipText, active && styles.payChipTextActive]}>{s.name}</Text>
                      <Text style={[styles.sourceBalHint, active && { color: colors.heroTextMuted }]}>
                        {formatCompactMoney(s.balance)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={styles.quickRow}>
                {[20000, 50000, 100000, 200000].map((v) => (
                  <TouchableOpacity
                    key={v}
                    style={styles.quickChip}
                    onPress={() => {
                      setAmountStr(String(v));
                      setFeeInputActive(false);
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.quickChipText}>{v / 1000}rb</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.costRow}>
                <TouchableOpacity
                  style={[styles.costBox, feeInputActive && styles.costBoxActive]}
                  onPress={() => {
                    setFeeInputActive(true);
                    setCostInputActive(false);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.costBoxLabel}>BIAYA ADMIN BANK / TRANSFER (opsional)</Text>
                  <Text style={styles.costBoxValue}>
                    {transferFeeStr ? formatIDR(Number(transferFeeStr)) : "-"}
                  </Text>
                </TouchableOpacity>
                {transferFeeStr !== "" && (
                  <TouchableOpacity
                    style={styles.costClear}
                    onPress={() => { setTransferFeeStr(""); setFeeInputActive(false); }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.costClearText}>reset</Text>
                  </TouchableOpacity>
                )}
              </View>

              <NumPad onDigit={appendDigit} onDelete={deleteDigit} />

              <View style={styles.profitBadgeRow}>
                <Text style={styles.presetProfit}>
                  Estimasi Laba: {formatIDR(saleFee - (Number(transferFeeStr) || 0))}
                </Text>
              </View>
            </>
          ) : (
            <>
              <Text style={styles.sheetPrice}>{formatIDR(Number(saleProduct?.price ?? 0))} / item</Text>
              <View style={styles.qtyRow}>
                <TouchableOpacity
                  style={styles.qtyBtn}
                  onPress={() => setQty(Math.max(1, qty - 1))}
                  accessibilityRole="button"
                  accessibilityLabel="Kurangi jumlah"
                >
                  <Minus size={20} color={colors.ink} strokeWidth={2.4} />
                </TouchableOpacity>
                <Text style={styles.qtyValue}>{qty}</Text>
                <TouchableOpacity
                  style={styles.qtyBtn}
                  onPress={() => setQty(qty + 1)}
                  accessibilityRole="button"
                  accessibilityLabel="Tambah jumlah"
                >
                  <Plus size={20} color={colors.ink} strokeWidth={2.4} />
                </TouchableOpacity>
              </View>
              <Text style={styles.pickerLabel}>Bayar dengan</Text>
              <View style={styles.payRow}>
                {PAYMENT_METHODS.map((m) => (
                  <TouchableOpacity
                    key={m}
                    style={[styles.payChip, payment === m && styles.payChipActive]}
                    onPress={() => setPayment(m)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: payment === m }}
                  >
                    <Text style={[styles.payChipText, payment === m && styles.payChipTextActive]}>
                      {PAYMENT_METHOD_LABELS[m]}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}
        </ScrollView>

        <View style={[styles.sheetTotalCard, { flexShrink: 0 }]}>
          <Text style={styles.sheetTotalLabel}>Total{isOpenAmount ? " bayar" : ""}</Text>
          <Text style={styles.sheetTotalValue}>{formatIDR(saleTotal)}</Text>
        </View>

        {saleError ? (
          <View style={[styles.saleErrorBox, { flexShrink: 0 }]}>
            <Text style={styles.saleErrorText}>{saleError}</Text>
          </View>
        ) : null}
        <View style={{ flexDirection: "row", gap: 10, flexShrink: 0 }}>
          <TouchableOpacity
            style={[styles.btnSecondary, { flex: 1 }]}
            onPress={() => { setSaleProduct(null); setEditingTxId(null); setSaleError(""); }}
            accessibilityRole="button"
          >
            <Text style={styles.btnSecondaryText}>Batal</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.btnPrimary, { flex: 2 }, !canConfirm && { opacity: 0.45 }]}
            onPress={confirmSale}
            disabled={!canConfirm}
            accessibilityRole="button"
          >
            <Text style={styles.btnPrimaryText}>{saving ? "Menyimpan..." : "OK, Catat"}</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>

      {/* ════════════════════════════════════════════════════════════════════════
          MODAL 8: Assign Pending Webhook Sheet
      ════════════════════════════════════════════════════════════════════════ */}
      <BottomSheetModal
        visible={assignTx !== null}
        onClose={() => setAssignTx(null)}
        maxWidth={sheetMaxWidth}
        sheetStyle={{ maxHeight: "82%", paddingBottom: Math.max(insets.bottom, 16) + 6 }}
      >
        <View style={styles.sheetHeaderRow}>
          <Text style={[styles.sheetTitle, { flex: 1 }]}>Konfirmasi Webhook Pending</Text>
          <TouchableOpacity
            style={styles.sheetCloseCircle}
            onPress={() => setAssignTx(null)}
            accessibilityRole="button"
            accessibilityLabel="Tutup panel konfirmasi"
          >
            <X size={18} color={colors.inkMuted} strokeWidth={2.2} />
          </TouchableOpacity>
        </View>

        {assignTx && (
          <View style={styles.assignInfoCard}>
            <Text style={styles.assignAmount}>{formatIDR(Number(assignTx.total))}</Text>
            <Text style={styles.assignNote}>{assignTx.note || "Notifikasi pembayaran masuk"}</Text>
          </View>
        )}

        <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 10 }}>
          <Text style={styles.inputLabel}>Pilih Produk</Text>
          <View style={styles.payRow}>
            {products.map((p) => {
              const active = assignProductId === p.id;
              return (
                <TouchableOpacity
                  key={p.id}
                  style={[styles.payChip, active && styles.payChipActive]}
                  onPress={() => {
                    setAssignProductId(p.id);
                    const opt = p.product_options?.find((o) => o.is_active) ?? null;
                    setAssignOptionId(opt?.id ?? null);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <Text style={[styles.payChipText, active && styles.payChipTextActive]}>{p.name}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {assignSelectedProduct?.pricing_mode === "preset" && (
            <>
              <Text style={styles.inputLabel}>Pilih Opsi</Text>
              <View style={styles.payRow}>
                {(assignSelectedProduct.product_options ?? [])
                  .filter((o) => o.is_active)
                  .map((o) => {
                    const active = assignOptionId === o.id;
                    return (
                      <TouchableOpacity
                        key={o.id}
                        style={[styles.payChip, active && styles.payChipActive]}
                        onPress={() => setAssignOptionId(o.id)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                      >
                        <Text style={[styles.payChipText, active && styles.payChipTextActive]}>
                          {o.label} ({formatIDR(Number(o.price))})
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
              </View>
            </>
          )}
        </ScrollView>

        <View style={{ flexDirection: "row", gap: 10, marginTop: 4, flexShrink: 0 }}>
          <TouchableOpacity
            style={[styles.btnSecondary, { flex: 1 }]}
            onPress={() => setAssignTx(null)}
            accessibilityRole="button"
          >
            <Text style={styles.btnSecondaryText}>Batal</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.btnPrimary, { flex: 2 }, (!assignProductId || assignSaving) && { opacity: 0.45 }]}
            onPress={submitAssignPending}
            disabled={!assignProductId || assignSaving}
            accessibilityRole="button"
          >
            <Text style={styles.btnPrimaryText}>{assignSaving ? "Menyimpan..." : "Konfirmasi"}</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>

      {/* ════════════════════════════════════════════════════════════════════════
          MODAL 9: Pindah / Mutasi Saldo Sheet
      ════════════════════════════════════════════════════════════════════════ */}
      <BottomSheetModal
        visible={mutationModalVisible}
        onClose={() => setMutationModalVisible(false)}
        maxWidth={sheetMaxWidth}
        sheetStyle={{ maxHeight: "90%", paddingBottom: Math.max(insets.bottom, 16) + 6 }}
      >
        <View style={styles.sheetHeaderRow}>
          <Text style={[styles.sheetTitle, { flex: 1 }]}>Pindah / Mutasi Saldo</Text>
          <TouchableOpacity
            style={styles.sheetCloseCircle}
            onPress={() => setMutationModalVisible(false)}
            accessibilityRole="button"
            accessibilityLabel="Tutup mutasi saldo"
          >
            <X size={18} color={colors.inkMuted} strokeWidth={2.2} />
          </TouchableOpacity>
        </View>

        <View style={styles.tabRow}>
          <TouchableOpacity
            style={[styles.tabBtn, mutationType === "wallet" && styles.tabBtnActive]}
            onPress={() => {
              setMutationType("wallet");
              setMutFrom(null);
              setMutTo(null);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: mutationType === "wallet" }}
          >
            <Text
              style={[styles.tabBtnText, mutationType === "wallet" && styles.tabBtnTextActive]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              Antar Dompet
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabBtn, mutationType === "cash" && styles.tabBtnActive]}
            onPress={() => {
              setMutationType("cash");
              setMutFrom("laci");
              setMutTo(null);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: mutationType === "cash" }}
          >
            <Text
              style={[styles.tabBtnText, mutationType === "cash" && styles.tabBtnTextActive]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              Kas ke Dompet
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabBtn, mutationType === "brankas_to_laci" && styles.tabBtnActive]}
            onPress={() => {
              setMutationType("brankas_to_laci");
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: mutationType === "brankas_to_laci" }}
          >
            <Text
              style={[styles.tabBtnText, mutationType === "brankas_to_laci" && styles.tabBtnTextActive]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              Brankas ke Laci
            </Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          style={{ flexShrink: 1 }}
          contentContainerStyle={{ gap: 12, paddingBottom: 4 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >

          {mutationType === "brankas_to_laci" ? (
            <>
              <Text style={styles.inputLabel}>Pilih Kas (Brankas ke Laci)</Text>
              <View style={styles.payRow}>
                {(
                  [
                    { seg: "konter", label: "Konter", brankas: brankasKonter, laci: laciKonter },
                    { seg: "warung", label: "Warung", brankas: brankasWarung, laci: laciWarung },
                  ] as const
                ).map((item) => {
                  const active = mutSegment === item.seg;
                  return (
                    <TouchableOpacity
                      key={item.seg}
                      style={[styles.sourceChip, { flex: 1 }, active && styles.payChipActive]}
                      onPress={() => setMutSegment(item.seg)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.payChipText, active && styles.payChipTextActive]}>
                        {item.label}
                      </Text>
                      <Text style={[styles.sourceBalHint, active && { color: colors.heroTextMuted }]}>
                        Brankas {item.brankas !== null ? formatCompactMoney(item.brankas) : "-"}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={styles.detailCard}>
                <View style={styles.detailRow}>
                  <Text style={styles.detailItemLabel}>
                    Asal: Brankas {mutSegment === "warung" ? "Warung" : "Konter"}
                  </Text>
                  <Text style={styles.detailItemVal}>
                    {mutSegment === "warung"
                      ? (brankasWarung !== null ? formatIDR(brankasWarung) : "-")
                      : (brankasKonter !== null ? formatIDR(brankasKonter) : "-")}
                  </Text>
                </View>
                <View style={styles.detailRow}>
                  <Text style={styles.detailItemLabel}>
                    Tujuan: Laci {mutSegment === "warung" ? "Warung" : "Konter"}
                  </Text>
                  <Text style={[styles.detailItemVal, { color: colors.warung }]}>
                    {mutSegment === "warung"
                      ? (laciWarung !== null ? formatIDR(laciWarung) : "-")
                      : (laciKonter !== null ? formatIDR(laciKonter) : "-")}
                  </Text>
                </View>
              </View>

              <View style={styles.quickRow}>
                {[50000, 100000, 200000, 500000].map((v) => (
                  <TouchableOpacity
                    key={v}
                    style={styles.quickChip}
                    onPress={() => setMutAmount(String(v))}
                    accessibilityRole="button"
                  >
                    <Text style={styles.quickChipText}>{v / 1000}rb</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Jumlah Uang</Text>
                <TextInput
                  style={styles.textInput}
                  value={mutAmount}
                  onChangeText={setMutAmount}
                  placeholder="Contoh: 100000"
                  placeholderTextColor={colors.inkMuted}
                  keyboardType="number-pad"
                />
                {mutAmount ? (
                  <Text style={styles.inputPreview}>
                    {formatIDR(Number(mutAmount.replace(/\D/g, "")) || 0)}
                  </Text>
                ) : null}
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Catatan (opsional)</Text>
                <TextInput
                  style={styles.textInput}
                  value={mutNote}
                  onChangeText={setMutNote}
                  placeholder="Contoh: Tambah uang kembalian"
                  placeholderTextColor={colors.inkMuted}
                />
              </View>
            </>
          ) : (
            <>
              {mutationType === "wallet" ? (
                <>
                  <Text style={styles.inputLabel}>Dompet Asal</Text>
                  <View style={styles.payRow}>
                    {sources.map((s) => {
                      const active = mutFrom === s.id;
                      return (
                        <TouchableOpacity
                          key={s.id}
                          style={[styles.sourceChip, active && styles.payChipActive]}
                          onPress={() => {
                            setMutFrom(s.id);
                            if (mutTo === s.id) setMutTo(null);
                          }}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                        >
                          <Text style={[styles.payChipText, active && styles.payChipTextActive]}>{s.name}</Text>
                          <Text style={[styles.sourceBalHint, active && { color: colors.heroTextMuted }]}>
                            {formatCompactMoney(s.balance)}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              ) : (
                <>
                  <Text style={styles.inputLabel}>Sumber Kas Fisik</Text>
                  <View style={styles.payRow}>
                    {["laci", "brankas"].map((kind) => {
                      const active = mutFrom === kind;
                      return (
                        <TouchableOpacity
                          key={kind}
                          style={[styles.payChip, active && styles.payChipActive]}
                          onPress={() => setMutFrom(kind)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                        >
                          <Text style={[styles.payChipText, active && styles.payChipTextActive]}>
                            {kind === "laci" ? "Laci Konter" : "Brankas Konter"}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </>
              )}

              <Text style={styles.inputLabel}>Dompet Tujuan</Text>
              <View style={styles.payRow}>
                {sources
                  .filter((s) => mutationType !== "wallet" || s.id !== mutFrom)
                  .map((s) => {
                    const active = mutTo === s.id;
                    return (
                      <TouchableOpacity
                        key={s.id}
                        style={[styles.sourceChip, active && styles.payChipActive]}
                        onPress={() => setMutTo(s.id)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                      >
                        <Text style={[styles.payChipText, active && styles.payChipTextActive]}>{s.name}</Text>
                        <Text style={[styles.sourceBalHint, active && { color: colors.heroTextMuted }]}>
                          {formatCompactMoney(s.balance)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Jumlah Uang</Text>
                <TextInput
                  style={styles.textInput}
                  value={mutAmount}
                  onChangeText={setMutAmount}
                  placeholder="Contoh: 100000"
                  placeholderTextColor={colors.inkMuted}
                  keyboardType="number-pad"
                />
                {mutAmount ? (
                  <Text style={styles.inputPreview}>
                    {formatIDR(Number(mutAmount.replace(/\D/g, "")) || 0)}
                  </Text>
                ) : null}
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>
                  {mutationType === "wallet" ? "Biaya Transfer Bank (opsional)" : "Biaya Admin Top Up (opsional)"}
                </Text>
                <TextInput
                  style={styles.textInput}
                  value={mutFee}
                  onChangeText={setMutFee}
                  placeholder="Contoh: 400"
                  placeholderTextColor={colors.inkMuted}
                  keyboardType="number-pad"
                />
                {mutFee ? (
                  <Text style={styles.inputPreview}>
                    {formatIDR(Number(mutFee.replace(/\D/g, "")) || 0)}
                  </Text>
                ) : null}
              </View>
            </>
          )}
        </ScrollView>

        <View style={{ flexDirection: "row", gap: 10, marginTop: 8, flexShrink: 0 }}>
          <TouchableOpacity
            style={[styles.btnSecondary, { flex: 1 }]}
            onPress={() => setMutationModalVisible(false)}
            accessibilityRole="button"
          >
            <Text style={styles.btnSecondaryText}>Batal</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.btnPrimary,
              { flex: 2 },
              (mutationSaving ||
                !mutAmount ||
                (mutationType !== "brankas_to_laci" && (!mutTo || !mutFrom))) && {
                opacity: 0.45,
              },
            ]}
            onPress={submitMutation}
            disabled={
              mutationSaving ||
              !mutAmount ||
              (mutationType !== "brankas_to_laci" && (!mutTo || !mutFrom))
            }
            accessibilityRole="button"
          >
            <Text style={styles.btnPrimaryText}>{mutationSaving ? "Menyimpan..." : "OK, Catat"}</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetModal>
    </View>
  );
}

function BottomSheetModal({
  visible,
  onClose,
  maxWidth,
  sheetStyle,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  maxWidth: number;
  sheetStyle?: object;
  children: React.ReactNode;
}) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.modalOverlay}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Tutup panel"
        />
        <View style={[styles.sheet, { maxWidth }, sheetStyle]}>
          <View style={styles.sheetHandle} />
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity
      style={[styles.chip, active && styles.chipActive]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  center: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.canvas },
  responsiveInner: { width: "100%", alignSelf: "center", gap: 14 },

  errorStateWrap: {
    flex: 1,
    backgroundColor: colors.canvas,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    gap: 10,
  },
  errorIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.konterSoft,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  errorTitle: { fontSize: 18, fontWeight: "900", color: colors.ink, textAlign: "center" },
  errorSub: { fontSize: 13, color: colors.inkMuted, textAlign: "center", lineHeight: 19 },
  retryBtn: {
    marginTop: 8,
    minHeight: 44,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: radii.pill,
    backgroundColor: colors.ink,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  retryBtnText: { fontSize: 14, fontWeight: "800", color: colors.surface },

  // ── Zone 1: Merchant Hero Header (Charcoal Anchor) ──
  heroZone: {
    backgroundColor: colors.ink,
    paddingHorizontal: 16,
    paddingBottom: 28,
    overflow: "hidden",
  },
  heroGlow: {
    position: "absolute",
    top: -60,
    right: -40,
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: colors.heroSurfaceSubtle,
  },
  heroTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  storePill: {
    flex: 1,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.heroSurface,
    borderWidth: 1,
    borderColor: colors.heroBorder,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  storeIconCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.target,
    alignItems: "center",
    justifyContent: "center",
  },
  storePillText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "700",
    color: colors.surface,
    fontVariant: ["tabular-nums"],
  },
  livePulseDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.liveGreen },
  heroHelpCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.heroSurface,
    borderWidth: 1,
    borderColor: colors.heroBorder,
    alignItems: "center",
    justifyContent: "center",
  },

  heroBalanceRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  heroBalanceLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.heroTextMuted,
  },
  heroBalanceValue: {
    fontSize: 27,
    fontWeight: "900",
    color: colors.surface,
    letterSpacing: -0.5,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
  },
  heroOmsetSub: {
    fontSize: 11,
    fontWeight: "600",
    color: colors.heroTextMuted,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  heroTransferTile: {
    minWidth: 70,
    minHeight: 58,
    paddingHorizontal: 12,
    borderRadius: 15,
    backgroundColor: colors.heroSurface,
    borderWidth: 1,
    borderColor: colors.heroBorder,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  heroTransferLabel: { fontSize: 11, fontWeight: "700", color: colors.surface },

  heroTxPreview: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 54,
    backgroundColor: colors.heroSurface,
    borderWidth: 1,
    borderColor: colors.heroBorder,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  heroTxPreviewTop: { flexDirection: "row", alignItems: "center", gap: 7 },
  heroRpCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  heroRpText: { fontSize: 8, fontWeight: "900", color: colors.warung },
  heroTxPreviewTitle: { fontSize: 12, fontWeight: "700", color: colors.surface, flex: 1 },
  heroTxPreviewSub: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.heroTextMuted,
    paddingLeft: 25,
    fontVariant: ["tabular-nums"],
  },

  heroWalletsScroll: { gap: 8, paddingRight: 4 },
  heroWalletPill: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 38,
    gap: 7,
    backgroundColor: colors.heroSurface,
    borderWidth: 1,
    borderColor: colors.heroBorder,
    borderRadius: radii.pill,
    paddingLeft: 6,
    paddingRight: 11,
    paddingVertical: 6,
  },
  heroWalletBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  heroWalletBadgeText: { fontSize: 9, fontWeight: "900" },
  heroWalletPillText: { fontSize: 11, fontWeight: "700", color: colors.surface },

  // ── Zone 2: Rounded Lower Sheet Body ──
  lowerCanvas: {
    backgroundColor: colors.canvas,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    marginTop: -14,
    paddingHorizontal: 16,
    paddingTop: 18,
  },

  feedback: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: colors.ink,
    borderRadius: radii.pill,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  feedbackText: { color: colors.surface, fontWeight: "700", fontSize: 12 },

  syncErrorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.konterSoft,
    borderRadius: radii.tile,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  syncErrorText: { flex: 1, fontSize: 12, fontWeight: "700", color: colors.konterInk },
  syncRetryPill: {
    minHeight: 32,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: radii.pill,
    backgroundColor: colors.konter,
  },
  syncRetryText: { fontSize: 11, fontWeight: "800", color: colors.surface },

  // 4-Col Quick Digital Grid Card
  quickGridCard: {
    backgroundColor: colors.surface,
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    gap: 14,
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.04,
    shadowRadius: 14,
    elevation: 2,
  },
  quickGridHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  quickGridHeading: { fontSize: 14, fontWeight: "800", color: colors.ink },
  inlineLinkBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    minHeight: 32,
  },
  quickGridLink: { fontSize: 12, fontWeight: "700", color: colors.warung },
  emptyDigitalBox: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radii.tile,
    padding: 14,
    gap: 3,
  },
  quickGridWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    rowGap: 16,
  },
  quickTile: {
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 3,
  },
  quickTileIconBox: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  quickTileLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: colors.ink,
    textAlign: "center",
    lineHeight: 14,
  },

  // Voucher & Fisik Section
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionHeading: { fontSize: 16, fontWeight: "900", color: colors.ink, letterSpacing: -0.2 },
  sectionActionLink: { fontSize: 12, fontWeight: "700", color: colors.warung },
  voucherGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  voucherCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 13,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    gap: 8,
  },
  voucherCardTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  voucherIconBox: {
    width: 32,
    height: 32,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  voucherTitle: { fontSize: 13, fontWeight: "800", color: colors.ink, lineHeight: 18 },
  voucherMetaRow: { flexDirection: "row", alignItems: "center", gap: 4, flexWrap: "wrap" },
  voucherPrice: { fontSize: 12, fontWeight: "800", color: colors.warung, fontVariant: ["tabular-nums"] },
  voucherStock: { fontSize: 11, fontWeight: "700", color: colors.inkMuted },
  emptyVoucherCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    gap: 4,
  },
  emptyVoucherTitle: { fontSize: 13, fontWeight: "800", color: colors.ink },
  emptyVoucherSub: { fontSize: 12, color: colors.inkMuted },

  // ── Zone 3: Fixed 5-Slot Bottom Dock ──
  bottomDock: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-around",
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.borderHairline,
    paddingTop: 8,
    paddingHorizontal: 6,
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 10,
  },
  dockItem: {
    flex: 1,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    paddingVertical: 2,
  },
  dockLabel: { fontSize: 10, fontWeight: "600", color: colors.inkMuted },
  dockBadge: {
    position: "absolute",
    top: -4,
    right: -10,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 3,
  },
  dockBadgeText: { fontSize: 9, fontWeight: "900", color: colors.surface },
  dockCenterWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "flex-end",
    marginTop: -24,
    gap: 3,
  },
  dockCenterFab: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: colors.ink,
    borderWidth: 4,
    borderColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: colors.ink,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.24,
    shadowRadius: 10,
    elevation: 8,
  },
  dockCenterLabel: { fontSize: 10, fontWeight: "800", color: colors.ink },

  // Shared Sheet styles
  modalOverlay: {
    flex: 1,
    backgroundColor: colors.backdrop,
    justifyContent: "flex-end",
    alignItems: "center",
  },
  sheet: {
    width: "100%",
    backgroundColor: colors.canvas,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 12,
    gap: 12,
  },
  sheetHandle: {
    flexShrink: 0,
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.sheetHandle,
    marginBottom: 2,
  },
  sheetHeaderRow: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  sheetTitle: { fontSize: 18, fontWeight: "900", color: colors.ink, letterSpacing: -0.3 },
  sheetSub: { fontSize: 11, fontWeight: "600", color: colors.inkMuted, marginTop: 1 },
  sheetPrice: { fontSize: 13, fontWeight: "600", color: colors.inkMuted },
  sheetCloseCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surfaceSubtle,
    alignItems: "center",
    justifyContent: "center",
  },

  searchBoxRow: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radii.tile,
    paddingLeft: 12,
    paddingRight: 6,
    backgroundColor: colors.surface,
    minHeight: 46,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600",
    color: colors.ink,
    paddingVertical: 10,
  },
  searchClearBtn: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 17,
  },

  chip: {
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radii.pill,
    paddingHorizontal: 14,
    minHeight: 36,
    justifyContent: "center",
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontSize: 12, fontWeight: "600", color: colors.inkMuted },
  chipTextActive: { color: colors.surface, fontWeight: "800" },
  empty: { textAlign: "center", color: colors.inkMuted, padding: 28, fontSize: 13 },

  // Catalog Modal Card
  catalogCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    gap: 6,
  },

  // Wallets Drawer List
  walletListRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 62,
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  walletListName: { fontSize: 14, fontWeight: "800", color: colors.ink },
  walletListSub: { fontSize: 11, color: colors.inkMuted },
  walletListBal: { fontSize: 14, fontWeight: "900", color: colors.ink, fontVariant: ["tabular-nums"] },

  // History List inside Modal
  walletFilterChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: colors.targetSoft,
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    minHeight: 36,
  },
  walletFilterChipText: { fontSize: 11, fontWeight: "800", color: colors.targetInk },
  txCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 60,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  txSegDot: { width: 8, height: 8, borderRadius: 4 },
  txName: { fontSize: 13, fontWeight: "800", color: colors.ink },
  txMetaRow: { flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" },
  txMeta: { fontSize: 11, color: colors.inkMuted, fontWeight: "500" },
  tagWallet: { backgroundColor: colors.surfaceSubtle, borderRadius: radii.pill, paddingHorizontal: 7, paddingVertical: 1 },
  tagWalletText: { fontSize: 9, fontWeight: "800", color: colors.ink },
  tagAuto: { backgroundColor: colors.warungSoft, borderRadius: radii.pill, paddingHorizontal: 7, paddingVertical: 1 },
  tagAutoText: { fontSize: 9, fontWeight: "800", color: colors.warungInk },
  tagVoid: { backgroundColor: colors.neutralSoft, borderRadius: radii.pill, paddingHorizontal: 7, paddingVertical: 1 },
  tagVoidText: { fontSize: 9, fontWeight: "800", color: colors.inkMuted },
  tagPending: { backgroundColor: colors.targetSoft, borderRadius: radii.pill, paddingHorizontal: 7, paddingVertical: 1 },
  tagPendingText: { fontSize: 9, fontWeight: "800", color: colors.targetInk },
  txTotal: { fontSize: 14, fontWeight: "900", color: colors.ink, fontVariant: ["tabular-nums"] },
  txVoided: { textDecorationLine: "line-through", color: colors.inkMuted },
  txChevron: { fontSize: 10, fontWeight: "700", color: colors.inkMuted },

  // Transaction Detail Sheet
  detailHeroCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    padding: 16,
    alignItems: "center",
    gap: 8,
  },
  detailTotal: { fontSize: 26, fontWeight: "900", color: colors.ink, fontVariant: ["tabular-nums"] },
  detailMetaPills: { flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "center" },
  detailPill: {
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  detailPillText: { fontSize: 11, fontWeight: "800", color: colors.ink },
  detailCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    padding: 14,
    gap: 8,
  },
  detailRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  detailItemLabel: { fontSize: 13, fontWeight: "700", color: colors.ink, flex: 1 },
  detailItemVal: { fontSize: 13, fontWeight: "800", color: colors.ink, fontVariant: ["tabular-nums"] },
  detailDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderHairline, paddingTop: 8, gap: 4 },
  detailMutedLabel: { fontSize: 12, color: colors.inkMuted, fontWeight: "600" },
  detailMutedVal: { fontSize: 12, color: colors.inkMuted, fontWeight: "700", fontVariant: ["tabular-nums"] },
  detailNote: { fontSize: 12, color: colors.inkMuted },

  voidConfirmBox: {
    backgroundColor: colors.konterSoft,
    borderRadius: radii.card,
    padding: 14,
    gap: 4,
  },
  voidConfirmTitle: { fontSize: 14, fontWeight: "900", color: colors.konterInk },
  voidConfirmSub: { fontSize: 12, color: colors.konterInk, opacity: 0.85 },

  // Wallet Modal
  walletModalHero: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    padding: 14,
  },
  walletIconBoxLg: { width: 42, height: 42, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  walletIconTextLg: { fontSize: 13, fontWeight: "900" },
  walletModalName: { fontSize: 13, fontWeight: "700", color: colors.inkMuted },
  walletModalBal: { fontSize: 22, fontWeight: "900", color: colors.ink, fontVariant: ["tabular-nums"] },
  walletActionBtn: {
    minHeight: 54,
    justifyContent: "center",
    backgroundColor: colors.surface,
    borderRadius: radii.tile,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 2,
  },
  walletActionTitle: { fontSize: 14, fontWeight: "800", color: colors.ink },
  walletActionSub: { fontSize: 11, color: colors.inkMuted },

  // Shift Summary Sheet
  summaryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  summaryTile: {
    backgroundColor: colors.surface,
    borderRadius: radii.tile,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    padding: 12,
    gap: 2,
  },
  summaryTileLabel: { fontSize: 9, fontWeight: "800", letterSpacing: 1, color: colors.inkMuted },
  summaryTileVal: { fontSize: 16, fontWeight: "900", color: colors.ink, fontVariant: ["tabular-nums"] },
  summaryTileSub: { fontSize: 10, fontWeight: "600", color: colors.inkMuted },

  // Sale Sheet Inputs
  amountDisplay: {
    borderWidth: 1.5,
    borderColor: colors.borderHairline,
    borderRadius: radii.card,
    backgroundColor: colors.surface,
    paddingVertical: 14,
    paddingHorizontal: 16,
    alignItems: "center",
    gap: 3,
  },
  amountDisplayLabel: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.2,
    textTransform: "uppercase",
    color: colors.inkMuted,
  },
  amountDisplayValue: { fontSize: 28, fontWeight: "900", color: colors.ink, fontVariant: ["tabular-nums"] },
  amountDisplayFee: { fontSize: 12, fontWeight: "700", color: colors.warung },

  pickerLabel: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.2,
    textTransform: "uppercase",
    color: colors.inkMuted,
    marginBottom: -4,
  },
  optionGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  optionChip: {
    minHeight: 54,
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: colors.borderHairline,
    borderRadius: radii.tile,
    paddingVertical: 11,
    paddingHorizontal: 6,
    alignItems: "center",
    gap: 2,
    backgroundColor: colors.surface,
  },
  optionChipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  optionLabel: { fontSize: 14, fontWeight: "800", color: colors.ink },
  optionPrice: { fontSize: 11, fontWeight: "600", color: colors.inkMuted },
  optionTextActive: { color: colors.surface },

  costRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  costBox: {
    flex: 1,
    minHeight: 52,
    borderWidth: 1.5,
    borderColor: colors.borderHairline,
    borderRadius: radii.tile,
    backgroundColor: colors.surface,
    paddingVertical: 10,
    paddingHorizontal: 14,
    gap: 2,
  },
  costBoxActive: { borderColor: colors.konter, backgroundColor: colors.konterSoft },
  costBoxLabel: {
    fontSize: 9,
    fontWeight: "800",
    letterSpacing: 1.2,
    textTransform: "uppercase",
    color: colors.inkMuted,
  },
  costBoxValue: { fontSize: 16, fontWeight: "800", color: colors.ink, fontVariant: ["tabular-nums"] },
  costBoxHint: { fontSize: 10, color: colors.inkMuted },
  costClear: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, paddingVertical: 8 },
  costClearText: { fontSize: 12, color: colors.konter, fontWeight: "700" },
  profitBadgeRow: { alignItems: "flex-end" },
  presetProfit: {
    fontSize: 12,
    color: colors.warungInk,
    fontWeight: "800",
    backgroundColor: colors.warungSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },

  quickRow: { flexDirection: "row", gap: 8 },
  quickChip: {
    flex: 1,
    minHeight: 40,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radii.pill,
    paddingVertical: 9,
    alignItems: "center",
    backgroundColor: colors.surface,
  },
  quickChipText: { fontSize: 12, fontWeight: "700", color: colors.ink },

  qtyRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 24, paddingVertical: 6 },
  qtyBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    alignItems: "center",
    justifyContent: "center",
  },
  qtyValue: { fontSize: 28, fontWeight: "900", minWidth: 48, textAlign: "center", color: colors.ink },

  payRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  payChip: {
    minHeight: 40,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radii.pill,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: colors.surface,
  },
  sourceChip: {
    minHeight: 44,
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: colors.surface,
    gap: 1,
  },
  sourceBalHint: { fontSize: 10, fontWeight: "700", color: colors.inkMuted },
  payChipActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  payChipText: { fontSize: 12, fontWeight: "700", color: colors.ink },
  payChipTextActive: { color: colors.surface, fontWeight: "800" },

  sheetTotalCard: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radii.tile,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  sheetTotalLabel: { fontSize: 13, fontWeight: "700", color: colors.inkMuted },
  sheetTotalValue: { fontSize: 20, fontWeight: "900", color: colors.ink, fontVariant: ["tabular-nums"] },

  saleErrorBox: {
    backgroundColor: colors.konterSoft,
    borderRadius: radii.tile,
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  saleErrorText: { color: colors.konterInk, fontSize: 12, fontWeight: "700" },

  btnPrimary: {
    minHeight: 48,
    justifyContent: "center",
    backgroundColor: colors.ink,
    borderRadius: radii.pill,
    paddingVertical: 14,
    alignItems: "center",
  },
  btnPrimaryWithIcon: {
    flexDirection: "row",
    gap: 8,
  },
  btnPrimaryText: { color: colors.surface, fontWeight: "800", fontSize: 14 },
  btnSecondary: {
    minHeight: 48,
    justifyContent: "center",
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radii.pill,
    paddingVertical: 14,
    alignItems: "center",
  },
  btnSecondaryText: { color: colors.ink, fontWeight: "700", fontSize: 14 },
  btnDanger: {
    minHeight: 48,
    justifyContent: "center",
    backgroundColor: colors.konter,
    borderRadius: radii.pill,
    paddingVertical: 14,
    alignItems: "center",
  },
  btnDangerText: { color: colors.surface, fontWeight: "800", fontSize: 14 },
  btnDangerSoft: {
    minHeight: 48,
    justifyContent: "center",
    backgroundColor: colors.konterSoft,
    borderRadius: radii.pill,
    paddingVertical: 14,
    alignItems: "center",
  },
  btnDangerSoftText: { color: colors.konterInk, fontWeight: "800", fontSize: 14 },

  assignInfoCard: {
    flexShrink: 0,
    backgroundColor: colors.surface,
    borderRadius: radii.tile,
    borderWidth: 1,
    borderColor: colors.borderHairline,
    padding: 14,
    gap: 3,
  },
  assignAmount: { fontSize: 20, fontWeight: "900", color: colors.ink, fontVariant: ["tabular-nums"] },
  assignNote: { fontSize: 12, color: colors.inkMuted },

  inputGroup: { gap: 5 },
  inputLabel: {
    fontSize: 10,
    fontWeight: "800",
    color: colors.inkMuted,
    textTransform: "uppercase",
    letterSpacing: 1.2,
  },
  textInput: {
    borderWidth: 1,
    borderColor: colors.borderHairline,
    borderRadius: radii.tile,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    fontWeight: "600",
    backgroundColor: colors.surface,
    color: colors.ink,
  },
  inputPreview: { color: colors.warung, fontSize: 12, fontWeight: "700" },
  tabRow: {
    flexShrink: 0,
    flexDirection: "row",
    gap: 6,
    backgroundColor: colors.surfaceSubtle,
    padding: 4,
    borderRadius: radii.pill,
  },
  tabBtn: {
    flex: 1,
    minHeight: 40,
    justifyContent: "center",
    borderRadius: radii.pill,
    paddingVertical: 9,
    paddingHorizontal: 8,
    alignItems: "center",
  },
  tabBtnActive: { backgroundColor: colors.ink },
  tabBtnText: { fontSize: 12, fontWeight: "700", color: colors.inkMuted },
  tabBtnTextActive: { color: colors.surface, fontWeight: "800" },
});
