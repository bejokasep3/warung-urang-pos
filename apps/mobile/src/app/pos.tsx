import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator, FlatList, Modal, ScrollView, StyleSheet, Text,
  TextInput, TouchableOpacity, View,
} from "react-native";
import { useRouter } from "expo-router";
import {
  formatIDR, PAYMENT_METHODS, PAYMENT_METHOD_LABELS,
  type PaymentMethod, type Database,
} from "@pos-kita/shared";
import { supabase } from "@/lib/supabase";
import { colors } from "@/lib/theme";
import { NumPad } from "@/components/numpad";

type Product = Database["public"]["Tables"]["products"]["Row"];
type ProductOption = Database["public"]["Tables"]["product_options"]["Row"];
type ProductFull = Product & { product_options: ProductOption[] };
type DepositSource = { id: string; name: string };
type Shift = Database["public"]["Tables"]["shifts"]["Row"];
type FeeTier = { product_id: string; min_amount: number; max_amount: number | null; fee: number };

const CASH = "cash"; // sentinel "bayar ke tunai" untuk tarik tunai
type ShiftTx = {
  id: string;
  total: number;
  status: string;
  source: string;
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

function formatElapsed(startedAt: string): string {
  const total = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const h = String(Math.floor(total / 3600)).padStart(2, "0");
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const s = String(total % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

export default function PosScreen() {
  const router = useRouter();
  const [shift, setShift] = useState<Shift | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [products, setProducts] = useState<ProductFull[]>([]);
  const [sources, setSources] = useState<DepositSource[]>([]);
  const [feeTiers, setFeeTiers] = useState<FeeTier[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [txs, setTxs] = useState<ShiftTx[]>([]);
  const [elapsed, setElapsed] = useState("00:00:00");
  const [loading, setLoading] = useState(true);

  // Modal penjualan cepat
  const [saleProduct, setSaleProduct] = useState<ProductFull | null>(null);
  const [qty, setQty] = useState(1);
  const [amountStr, setAmountStr] = useState("");
  const [costStr, setCostStr] = useState("");
  const [costInputActive, setCostInputActive] = useState(false);
  const [selectedSource, setSelectedSource] = useState<string | null>(null);
  const [selectedOption, setSelectedOption] = useState<ProductOption | null>(null);
  const [payment, setPayment] = useState<PaymentMethod>("cash");
  const [saving, setSaving] = useState(false);

  const [txModalVisible, setTxModalVisible] = useState(false);
  const [feedback, setFeedback] = useState("");
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Modal Mutasi/Pindah Saldo
  const [mutationModalVisible, setMutationModalVisible] = useState(false);
  const [mutationType, setMutationType] = useState<"wallet" | "cash">("wallet");
  const [mutFrom, setMutFrom] = useState<string | null>(null); // wallet id or cash source ('laci' | 'brankas')
  const [mutTo, setMutTo] = useState<string | null>(null); // wallet id
  const [mutAmount, setMutAmount] = useState("");
  const [mutFee, setMutFee] = useState("");
  const [mutationSaving, setMutationSaving] = useState(false);

  // Input biaya transfer open_amount
  const [transferFeeStr, setTransferFeeStr] = useState("");
  const [feeInputActive, setFeeInputActive] = useState(false);

  const [editingTxId, setEditingTxId] = useState<string | null>(null);
  const [saleError, setSaleError] = useState("");

  const showFeedback = useCallback((msg: string) => {
    setFeedback(msg);
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = setTimeout(() => setFeedback(""), 2500);
  }, []);

  const refreshData = useCallback(async (shiftId: string) => {
    const { data } = await supabase
      .from("transactions")
      .select("id, total, status, source, payment_method, created_at, note, source_id, transaction_items(product_id, product_name, qty, unit_price, unit_cost)")
      .eq("shift_id", shiftId)
      .order("created_at", { ascending: false })
      .limit(50);
    setTxs((data as unknown as ShiftTx[]) ?? []);
  }, []);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        router.replace("/login");
        return;
      }
      const { data: activeShift } = await supabase
        .from("shifts")
        .select("*")
        .eq("staff_id", user.id)
        .eq("status", "active")
        .maybeSingle();
      if (!activeShift) {
        router.replace("/attendance");
        return;
      }
      setShift(activeShift);

      const [profileRes, productsRes, tiersRes, sourcesRes] = await Promise.all([
        supabase.from("profiles").select("display_name").eq("id", user.id).single(),
        supabase.from("products").select("*, product_options(*)").eq("is_active", true).order("name"),
        supabase.from("fee_tiers").select("product_id, min_amount, max_amount, fee"),
        supabase.from("deposit_sources").select("id, name").eq("is_active", true).order("name"),
      ]);
      setDisplayName(profileRes.data?.display_name ?? "");
      setProducts((productsRes.data as unknown as ProductFull[]) ?? []);
      setFeeTiers((tiersRes.data as FeeTier[]) ?? []);
      setSources((sourcesRes.data as DepositSource[]) ?? []);
      await refreshData(activeShift.id);
      setLoading(false);
    })();
  }, [router, refreshData]);

  // Timer shift
  useEffect(() => {
    if (!shift) return;
    const t = setInterval(() => setElapsed(formatElapsed(shift.started_at)), 1000);
    return () => clearInterval(t);
  }, [shift]);

  // Poll data tiap 30 detik (transaksi webhook bisa masuk kapan saja)
  useEffect(() => {
    if (!shift) return;
    const t = setInterval(() => refreshData(shift.id), 30_000);
    return () => clearInterval(t);
  }, [shift, refreshData]);

  const categories = useMemo(
    () => [...new Set(products.map((p) => p.category).filter((c): c is string => !!c))].sort(),
    [products],
  );

  const filtered = useMemo(
    () =>
      products.filter(
        (p) =>
          (!category || p.category === category) &&
          p.name.toLowerCase().includes(search.toLowerCase()),
      ),
    [products, search, category],
  );

  const shiftTotal = txs
    .filter((t) => t.status === "confirmed")
    .reduce((sum, t) => sum + Number(t.total), 0);
  const txCount = txs.filter((t) => t.status === "confirmed").length;

  function openSale(product: ProductFull) {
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
    setSelectedSource(product.deposit_source_id ?? null);
    setPayment("cash");
  }

  function startEditTx(tx: ShiftTx) {
    setTxModalVisible(false);
    setEditingTxId(tx.id);
    setSaleError("");

    // 3. Find the item
    const item = tx.transaction_items[0];
    if (!item) return;

    // Find the product in our products list
    const product = products.find((p) => p.name === item.product_name || p.id === item.product_id);
    if (!product) {
      showFeedback("Gagal: Produk tidak ditemukan atau sudah tidak aktif");
      return;
    }

    // 4. Fill the sale form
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

  function openMutationModal() {
    setMutationType("wallet");
    setMutFrom(null);
    setMutTo(null);
    setMutAmount("");
    setMutFee("");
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
      showFeedback(`✓ Transfer berhasil dicatat`);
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
      showFeedback(`✓ Top up dari kas ${mutFrom} berhasil dicatat`);
    }

    setMutationModalVisible(false);
    if (shift) refreshData(shift.id);
  }

  /** Hitung biaya admin produk nominal bebas dari aturan range (untuk preview). */
  function calcFee(productId: string, amount: number): number {
    const candidates = feeTiers
      .filter((t) => t.product_id === productId
        && amount >= Number(t.min_amount)
        && (t.max_amount === null || amount <= Number(t.max_amount)))
      .sort((a, b) => Number(b.min_amount) - Number(a.min_amount));
    return candidates.length > 0 ? Number(candidates[0].fee) : 0;
  }

  // Input nominal lewat numpad kustom (tanpa keyboard sistem)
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
        return next.length > 9 ? prev : next; // batasi maks 999.999.999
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
  const isTarik = saleProduct?.balance_effect === "credit"; // tarik tunai
  const isTokenListrik = saleProduct?.category === "Token Listrik";

  const saleAmount = Number(amountStr.replace(/\D/g, "")) || 0;
  const saleFee = isOpenAmount && saleProduct ? calcFee(saleProduct.id, saleAmount) : 0;
  const saleTotal = isPreset
    ? Number(selectedOption?.price ?? 0)
    : isOpenAmount
      ? saleAmount + saleFee
      : Number(saleProduct?.price ?? 0) * qty;

  // Modal preset: gunakan input staff jika diisi, fallback ke cost opsi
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
    else if (!isFixed) pay = "cash"; // digital konter: pelanggan bayar tunai

    const args: any = {
      p_product_id: saleProduct.id,
      p_payment: pay,
    };
    if (sourceId) args.p_source_id = sourceId;
    if (isPreset && selectedOption) {
      args.p_option_id = selectedOption.id;
      args.p_qty = 1;
      if (costStr) args.p_cost = Number(costStr);
    } else if (isOpenAmount) {
      args.p_amount = saleAmount;
      if (transferFeeStr) {
        args.p_cost = saleAmount + Number(transferFeeStr);
      }
    } else {
      args.p_qty = qty;
    }

    let res;
    if (editingTxId) {
      args.p_tx_id = editingTxId;
      res = await supabase.rpc("edit_sale", args);
    } else {
      res = await supabase.rpc("create_sale", args);
    }

    const { error } = res;
    setSaving(false);
    if (error) {
      setSaleError(error.message);
      return;
    }
    setSaleError("");
    showFeedback(editingTxId ? `✓ Transaksi diperbarui` : `✓ ${saleProduct.name} ${formatIDR(saleTotal)} tercatat`);
    setSaleProduct(null);
    setEditingTxId(null);
    refreshData(shift.id);
  }

  async function voidTx(tx: ShiftTx) {
    const { error } = await supabase.rpc("void_transaction", { p_tx_id: tx.id });
    if (error) {
      showFeedback(`Gagal void: ${error.message}`);
      return;
    }
    showFeedback("Transaksi di-void");
    if (shift) refreshData(shift.id);
  }



  if (loading || !shift) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerName}>{displayName}</Text>
          <Text style={styles.headerTimer}>⏱ {elapsed}</Text>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={styles.headerTotal}>{formatIDR(shiftTotal)}</Text>
          <Text style={styles.headerSub}>{txCount} transaksi</Text>
        </View>
      </View>

      <View style={styles.actionRow}>
        <TouchableOpacity style={styles.actionBtn} onPress={() => setTxModalVisible(true)}>
          <Text style={styles.actionBtnText}>Riwayat</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.actionBtn} onPress={openMutationModal}>
          <Text style={styles.actionBtnText}>Pindah Saldo</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }} />
        <TouchableOpacity
          style={[styles.actionBtn, styles.actionBtnDanger]}
          onPress={() => router.push("/end-shift")}
        >
          <Text style={styles.actionBtnDangerText}>Tutup Shift</Text>
        </TouchableOpacity>
      </View>

      {feedback ? (
        <View style={styles.feedback}>
          <Text style={styles.feedbackText}>{feedback}</Text>
        </View>
      ) : null}

      {/* Pencarian & kategori */}
      <TextInput
        style={styles.search}
        value={search}
        onChangeText={setSearch}
        placeholder="Cari produk..."
        placeholderTextColor={colors.textMuted}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chips}
        contentContainerStyle={{ gap: 6, paddingHorizontal: 16 }}
      >
        <Chip label="Semua" active={category === null} onPress={() => setCategory(null)} />
        {categories.map((c) => (
          <Chip key={c} label={c} active={category === c} onPress={() => setCategory(c)} />
        ))}
      </ScrollView>

      {/* Grid produk */}
      <FlatList
        data={filtered}
        numColumns={2}
        keyExtractor={(p) => p.id}
        columnWrapperStyle={{ gap: 10, paddingHorizontal: 16 }}
        contentContainerStyle={{ gap: 10, paddingBottom: 24 }}
        ListEmptyComponent={<Text style={styles.empty}>Tidak ada produk</Text>}
        renderItem={({ item }) => {
          const stock = item.stock_qty === null ? null : Number(item.stock_qty);
          const outOfStock = stock !== null && stock <= 0;
          return (
            <TouchableOpacity
              style={[styles.productCard, outOfStock && { opacity: 0.4 }]}
              onPress={() => openSale(item)}
              disabled={outOfStock}
            >
              <Text style={styles.productName} numberOfLines={2}>{item.name}</Text>
              <Text style={styles.productPrice}>
                {item.pricing_mode === "open_amount" ? "Nominal bebas" : formatIDR(Number(item.price))}
              </Text>
              <View style={styles.productMeta}>
                <Text style={styles.productCategory}>{item.category ?? (item.type === "digital" ? "Digital" : "Fisik")}</Text>
                {stock !== null && (
                  <Text style={[styles.productStock, stock <= 5 && { color: colors.danger }]}>
                    stok {stock}
                  </Text>
                )}
              </View>
            </TouchableOpacity>
          );
        }}
      />

      {/* Modal penjualan */}
      <Modal
        visible={saleProduct !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setSaleProduct(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.sheet, { maxHeight: "92%" }]}>
            <Text style={styles.sheetTitle}>
              {editingTxId ? "Edit: " : ""}{saleProduct?.name}
            </Text>

            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerStyle={{ gap: 12 }}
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
                            style={[styles.optionChip, active && styles.optionChipActive]}
                            onPress={() => {
                              setSelectedOption(o);
                              setCostStr("");
                              setCostInputActive(false);
                            }}
                          >
                            <Text style={[styles.optionLabel, active && styles.optionTextActive]}>{o.label}</Text>
                            <Text style={[styles.optionPrice, active && styles.optionTextActive]}>
                              {formatIDR(Number(o.price))}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                  </View>

                  {/* Sumber dana — wajib untuk preset */}
                  <Text style={styles.pickerLabel}>Sumber dana</Text>
                  <View style={styles.payRow}>
                    {sources.map((s) => {
                      const active = selectedSource === s.id;
                      return (
                        <TouchableOpacity
                          key={s.id}
                          style={[styles.payChip, active && styles.payChipActive]}
                          onPress={() => setSelectedSource(s.id)}
                        >
                          <Text style={[styles.payChipText, active && styles.payChipTextActive]}>{s.name}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  {/* Input modal aktual — opsional, pra-isi dari cost opsi */}
                  {!isTokenListrik && (
                    <View style={styles.costRow}>
                      <TouchableOpacity
                        style={[styles.costBox, costInputActive && styles.costBoxActive]}
                        onPress={() => setCostInputActive(true)}
                      >
                        <Text style={styles.costBoxLabel}>MODAL (opsional)</Text>
                        <Text style={styles.costBoxValue}>
                          {costStr ? formatIDR(Number(costStr)) : selectedOption ? formatIDR(Number(selectedOption.cost)) : "—"}
                        </Text>
                        {costStr === "" && selectedOption && Number(selectedOption.cost) > 0 && (
                          <Text style={styles.costBoxHint}>dari data produk</Text>
                        )}
                      </TouchableOpacity>
                      {costStr !== "" && (
                        <TouchableOpacity
                          style={styles.costClear}
                          onPress={() => { setCostStr(""); setCostInputActive(false); }}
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
                    <Text style={styles.presetProfit}>
                      Laba: {formatIDR(Number(selectedOption.price) - saleCost)}
                    </Text>
                  )}
                </>
              ) : isOpenAmount ? (
                <>
                  <TouchableOpacity
                    style={[styles.amountDisplay, !feeInputActive && { borderColor: colors.accent }]}
                    onPress={() => {
                      setFeeInputActive(false);
                      setCostInputActive(false);
                    }}
                  >
                    <Text style={styles.amountDisplayLabel}>Nominal transaksi</Text>
                    <Text style={styles.amountDisplayValue}>{formatIDR(saleAmount)}</Text>
                    <Text style={styles.amountDisplayFee}>Biaya admin + {formatIDR(saleFee)}</Text>
                  </TouchableOpacity>

                  <Text style={styles.pickerLabel}>{isTarik ? "Bayar ke" : "Sumber dana"}</Text>
                  <View style={styles.payRow}>
                    {isTarik && (
                      <TouchableOpacity
                        style={[styles.payChip, selectedSource === CASH && styles.payChipActive]}
                        onPress={() => setSelectedSource(CASH)}
                      >
                        <Text style={[styles.payChipText, selectedSource === CASH && styles.payChipTextActive]}>
                          Tunai
                        </Text>
                      </TouchableOpacity>
                    )}
                    {sources.map((s) => {
                      const active = selectedSource === s.id;
                      return (
                        <TouchableOpacity
                          key={s.id}
                          style={[styles.payChip, active && styles.payChipActive]}
                          onPress={() => setSelectedSource(s.id)}
                        >
                          <Text style={[styles.payChipText, active && styles.payChipTextActive]}>{s.name}</Text>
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
                      >
                        <Text style={styles.quickChipText}>{v / 1000}rb</Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {/* Input Biaya Admin / Transfer bank (opsional) */}
                  <View style={styles.costRow}>
                    <TouchableOpacity
                      style={[styles.costBox, feeInputActive && styles.costBoxActive]}
                      onPress={() => {
                        setFeeInputActive(true);
                        setCostInputActive(false);
                      }}
                    >
                      <Text style={styles.costBoxLabel}>BIAYA ADMIN BANK / TRANSFER (opsional)</Text>
                      <Text style={styles.costBoxValue}>
                        {transferFeeStr ? formatIDR(Number(transferFeeStr)) : "—"}
                      </Text>
                    </TouchableOpacity>
                    {transferFeeStr !== "" && (
                      <TouchableOpacity
                        style={styles.costClear}
                        onPress={() => { setTransferFeeStr(""); setFeeInputActive(false); }}
                      >
                        <Text style={styles.costClearText}>reset</Text>
                      </TouchableOpacity>
                    )}
                  </View>

                  <NumPad onDigit={appendDigit} onDelete={deleteDigit} />

                  <Text style={styles.presetProfit}>
                    Estimasi Laba: {formatIDR(saleFee - (Number(transferFeeStr) || 0))}
                  </Text>
                </>
              ) : (
                <>
                  <Text style={styles.sheetPrice}>{formatIDR(Number(saleProduct?.price ?? 0))} / item</Text>
                  <View style={styles.qtyRow}>
                    <TouchableOpacity style={styles.qtyBtn} onPress={() => setQty(Math.max(1, qty - 1))}>
                      <Text style={styles.qtyBtnText}>−</Text>
                    </TouchableOpacity>
                    <Text style={styles.qtyValue}>{qty}</Text>
                    <TouchableOpacity style={styles.qtyBtn} onPress={() => setQty(qty + 1)}>
                      <Text style={styles.qtyBtnText}>+</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={styles.pickerLabel}>Bayar dengan</Text>
                  <View style={styles.payRow}>
                    {PAYMENT_METHODS.map((m) => (
                      <TouchableOpacity
                        key={m}
                        style={[styles.payChip, payment === m && styles.payChipActive]}
                        onPress={() => setPayment(m)}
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

            <View style={styles.sheetTotalRow}>
              <Text style={styles.sheetTotalLabel}>Total{isOpenAmount ? " bayar" : ""}</Text>
              <Text style={styles.sheetTotalValue}>{formatIDR(saleTotal)}</Text>
            </View>

            {saleError ? (
              <View style={styles.saleErrorBox}>
                <Text style={styles.saleErrorText}>{saleError}</Text>
              </View>
            ) : null}
            <View style={{ flexDirection: "row", gap: 10 }}>
              <TouchableOpacity style={[styles.btnSecondary, { flex: 1 }]} onPress={() => { setSaleProduct(null); setEditingTxId(null); setSaleError(""); }}>
                <Text style={styles.btnSecondaryText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.btnPrimary, { flex: 2 }, !canConfirm && { opacity: 0.5 }]}
                onPress={confirmSale}
                disabled={!canConfirm}
              >
                <Text style={styles.btnPrimaryText}>{saving ? "Menyimpan..." : "OK, Catat"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal riwayat shift */}
      <Modal visible={txModalVisible} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={[styles.sheet, { maxHeight: "75%" }]}>
            <Text style={styles.sheetTitle}>Transaksi Shift Ini</Text>
            <FlatList
              data={txs}
              keyExtractor={(t) => t.id}
              ListEmptyComponent={<Text style={styles.empty}>Belum ada transaksi</Text>}
              renderItem={({ item }) => (
                <View style={styles.txRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.txName} numberOfLines={1}>
                      {item.transaction_items.length > 0
                        ? item.transaction_items.map((i) => `${i.product_name} ×${Number(i.qty)}`).join(", ")
                        : item.note ?? "(webhook)"}
                    </Text>
                    <Text style={styles.txMeta}>
                      {new Date(item.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
                      {" · "}{PAYMENT_METHOD_LABELS[item.payment_method]}
                      {item.source === "webhook" && " · auto"}
                      {item.status === "voided" && " · VOID"}
                      {item.status === "pending_review" && " · review"}
                    </Text>
                  </View>
                  <Text style={[styles.txTotal, item.status === "voided" && styles.txVoided]}>
                    {formatIDR(Number(item.total))}
                  </Text>
                  {item.status === "confirmed" && item.source === "manual" && (
                    <View style={{ flexDirection: "row", gap: 12 }}>
                      <TouchableOpacity onPress={() => startEditTx(item)}>
                        <Text style={{ color: colors.primary, fontSize: 12, fontWeight: "700", padding: 4 }}>Edit</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => voidTx(item)}>
                        <Text style={styles.txVoidBtn}>Void</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              )}
            />
            <TouchableOpacity style={styles.btnSecondary} onPress={() => setTxModalVisible(false)}>
              <Text style={styles.btnSecondaryText}>Tutup</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Modal Mutasi Saldo */}
      <Modal
        visible={mutationModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setMutationModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.sheet, { maxHeight: "90%" }]}>
            <Text style={styles.sheetTitle}>Pindah / Mutasi Saldo</Text>

            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerStyle={{ gap: 12 }}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {/* Tab Selector */}
              <View style={styles.tabRow}>
                <TouchableOpacity
                  style={[styles.tabBtn, mutationType === "wallet" && styles.tabBtnActive]}
                  onPress={() => {
                    setMutationType("wallet");
                    setMutFrom(null);
                    setMutTo(null);
                  }}
                >
                  <Text style={[styles.tabBtnText, mutationType === "wallet" && styles.tabBtnTextActive]}>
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
                >
                  <Text style={[styles.tabBtnText, mutationType === "cash" && styles.tabBtnTextActive]}>
                    Dari Kas Fisik
                  </Text>
                </TouchableOpacity>
              </View>

              {mutationType === "wallet" ? (
                <>
                  <Text style={styles.inputLabel}>Dompet Asal</Text>
                  <View style={styles.payRow}>
                    {sources.map((s) => {
                      const active = mutFrom === s.id;
                      return (
                        <TouchableOpacity
                          key={s.id}
                          style={[styles.payChip, active && styles.payChipActive]}
                          onPress={() => {
                            setMutFrom(s.id);
                            if (mutTo === s.id) setMutTo(null);
                          }}
                        >
                          <Text style={[styles.payChipText, active && styles.payChipTextActive]}>{s.name}</Text>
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
                        style={[styles.payChip, active && styles.payChipActive]}
                        onPress={() => setMutTo(s.id)}
                      >
                        <Text style={[styles.payChipText, active && styles.payChipTextActive]}>{s.name}</Text>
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
                  placeholderTextColor={colors.textMuted}
                  keyboardType="number-pad"
                />
                {mutAmount ? (
                  <Text style={{ color: colors.accent, fontSize: 13, fontWeight: "600", marginTop: 4 }}>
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
                  placeholderTextColor={colors.textMuted}
                  keyboardType="number-pad"
                />
                {mutFee ? (
                  <Text style={{ color: colors.accent, fontSize: 13, fontWeight: "600", marginTop: 4 }}>
                    {formatIDR(Number(mutFee.replace(/\D/g, "")) || 0)}
                  </Text>
                ) : null}
              </View>
            </ScrollView>

            <View style={{ flexDirection: "row", gap: 10, marginTop: 10 }}>
              <TouchableOpacity
                style={[styles.btnSecondary, { flex: 1 }]}
                onPress={() => setMutationModalVisible(false)}
              >
                <Text style={styles.btnSecondaryText}>Batal</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.btnPrimary,
                  { flex: 2 },
                  (!mutTo || !mutFrom || !mutAmount || mutationSaving) && { opacity: 0.5 },
                ]}
                onPress={submitMutation}
                disabled={!mutTo || !mutFrom || !mutAmount || mutationSaving}
              >
                <Text style={styles.btnPrimaryText}>{mutationSaving ? "Menyimpan..." : "OK, Catat"}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity
      style={[styles.chip, active && styles.chipActive]}
      onPress={onPress}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingTop: 52 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  header: {
    flexDirection: "row", alignItems: "center", paddingHorizontal: 16,
    paddingBottom: 8,
  },
  headerName: { fontSize: 16, fontWeight: "800", color: colors.text },
  headerTimer: { fontSize: 13, color: colors.accent, fontWeight: "700", fontVariant: ["tabular-nums"] },
  headerTotal: { fontSize: 18, fontWeight: "800", color: colors.text },
  headerSub: { fontSize: 12, color: colors.textMuted },
  actionRow: { flexDirection: "row", gap: 8, paddingHorizontal: 16, paddingBottom: 8 },
  actionBtn: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 2,
    paddingHorizontal: 12, paddingVertical: 6, backgroundColor: colors.card,
  },
  actionBtnText: { fontSize: 13, fontWeight: "600", color: colors.text },
  actionBtnWarning: { backgroundColor: colors.warningBg, borderColor: colors.warning },
  actionBtnWarningText: { fontSize: 13, fontWeight: "700", color: colors.warning },
  actionBtnDanger: { borderColor: colors.danger },
  actionBtnDangerText: { fontSize: 13, fontWeight: "700", color: colors.danger },
  feedback: {
    marginHorizontal: 16, marginBottom: 6, backgroundColor: colors.primaryDark,
    borderRadius: 2, paddingVertical: 8, paddingHorizontal: 12,
  },
  feedbackText: { color: "#fff", fontWeight: "600", fontSize: 13 },
  saleErrorBox: {
    backgroundColor: "rgba(248,113,113,0.12)", borderWidth: 1, borderColor: "rgba(248,113,113,0.4)",
    borderRadius: 2, paddingVertical: 8, paddingHorizontal: 12,
  },
  saleErrorText: { color: "#f87171", fontSize: 13, fontWeight: "600" },
  search: {
    marginHorizontal: 16, marginBottom: 8, borderWidth: 1, borderColor: colors.border,
    borderRadius: 2, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15,
    backgroundColor: colors.card, color: colors.text,
  },
  chips: { flexGrow: 0, marginBottom: 10 },
  chip: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 2,
    paddingHorizontal: 12, paddingVertical: 5, backgroundColor: colors.card,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 13, color: colors.text },
  chipTextActive: { color: "#fff", fontWeight: "700" },
  productCard: {
    flex: 1, backgroundColor: colors.card, borderRadius: 2, padding: 12,
    borderWidth: 1, borderColor: colors.border, gap: 4,
  },
  productName: { fontSize: 14, fontWeight: "700", color: colors.text },
  productPrice: { fontSize: 15, fontWeight: "800", color: colors.accent },
  productMeta: { flexDirection: "row", justifyContent: "space-between" },
  productCategory: { fontSize: 11, color: colors.textMuted },
  productStock: { fontSize: 11, color: colors.textMuted, fontWeight: "600" },
  empty: { textAlign: "center", color: colors.textMuted, padding: 24 },
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.7)", justifyContent: "flex-end" },
  sheet: {
    backgroundColor: colors.bg, borderTopLeftRadius: 2, borderTopRightRadius: 2,
    padding: 20, gap: 12,
  },
  sheetTitle: { fontSize: 17, fontWeight: "800", color: colors.text },
  sheetPrice: { fontSize: 14, color: colors.textMuted },
  amountDisplay: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 2,
    backgroundColor: colors.field, paddingVertical: 12, paddingHorizontal: 14,
    alignItems: "center", gap: 2,
  },
  amountDisplayLabel: {
    fontSize: 10, fontWeight: "700", letterSpacing: 1.5,
    textTransform: "uppercase", color: colors.textMuted,
  },
  amountDisplayValue: { fontSize: 30, fontWeight: "800", color: colors.text },
  amountDisplayFee: { fontSize: 13, fontWeight: "600", color: colors.accent },
  pickerLabel: {
    fontSize: 10, fontWeight: "700", letterSpacing: 1.5,
    textTransform: "uppercase", color: colors.textMuted, marginBottom: -4,
  },
  optionGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  optionChip: {
    width: "31.5%", borderWidth: 1, borderColor: colors.border, borderRadius: 2,
    paddingVertical: 10, paddingHorizontal: 6, alignItems: "center", gap: 2,
    backgroundColor: colors.card,
  },
  optionChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  optionLabel: { fontSize: 14, fontWeight: "800", color: colors.text },
  optionPrice: { fontSize: 11, color: colors.textMuted },
  optionTextActive: { color: "#fff" },
  refDisplay: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 2,
    backgroundColor: colors.field, paddingVertical: 10, alignItems: "center", gap: 2,
  },
  refValue: { fontSize: 18, fontWeight: "700", color: colors.text, letterSpacing: 1 },
  costRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  costBox: {
    flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 2,
    backgroundColor: colors.field, paddingVertical: 10, paddingHorizontal: 12, gap: 2,
  },
  costBoxActive: { borderColor: colors.accent },
  costBoxLabel: {
    fontSize: 9, fontWeight: "700", letterSpacing: 1.5,
    textTransform: "uppercase", color: colors.textMuted,
  },
  costBoxValue: { fontSize: 16, fontWeight: "700", color: colors.text },
  costBoxHint: { fontSize: 10, color: colors.textMuted },
  costClear: { paddingHorizontal: 10, paddingVertical: 8 },
  costClearText: { fontSize: 12, color: colors.textMuted, fontWeight: "600" },
  presetProfit: {
    fontSize: 12, color: colors.accent, fontWeight: "700", textAlign: "right",
  },
  quickRow: { flexDirection: "row", gap: 8 },
  quickChip: {
    flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 2,
    paddingVertical: 8, alignItems: "center", backgroundColor: colors.card,
  },
  quickChipText: { fontSize: 13, fontWeight: "600", color: colors.text },
  qtyRow: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 24,
  },
  qtyBtn: {
    width: 48, height: 48, borderRadius: 2, backgroundColor: colors.card,
    borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center",
  },
  qtyBtnText: { fontSize: 24, fontWeight: "700", color: colors.text },
  qtyValue: { fontSize: 28, fontWeight: "800", minWidth: 48, textAlign: "center", color: colors.text },
  payRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  payChip: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 2,
    paddingHorizontal: 14, paddingVertical: 8, backgroundColor: colors.card,
  },
  payChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  payChipText: { fontSize: 13, color: colors.text },
  payChipTextActive: { color: "#fff", fontWeight: "700" },
  sheetTotalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  sheetTotalLabel: { fontSize: 14, color: colors.textMuted },
  sheetTotalValue: { fontSize: 22, fontWeight: "800", color: colors.text },
  btnPrimary: {
    backgroundColor: colors.primary, borderRadius: 2, paddingVertical: 14, alignItems: "center",
  },
  btnPrimaryText: { color: "#fff", fontWeight: "700", fontSize: 16 },
  btnSecondary: {
    backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border,
    borderRadius: 2, paddingVertical: 14, alignItems: "center",
  },
  btnSecondaryText: { color: colors.text, fontWeight: "700" },
  txRow: {
    flexDirection: "row", alignItems: "center", gap: 10,
    borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 10,
  },
  txName: { fontSize: 14, fontWeight: "600", color: colors.text },
  txMeta: { fontSize: 12, color: colors.textMuted },
  txTotal: { fontSize: 14, fontWeight: "700", color: colors.text },
  txVoided: { textDecorationLine: "line-through", color: colors.textMuted },
  txVoidBtn: { color: colors.danger, fontSize: 12, fontWeight: "700", padding: 4 },
  pendingBox: {
    backgroundColor: colors.warningBg, borderRadius: 2, padding: 12,
    borderWidth: 1, borderColor: colors.warning, gap: 4,
  },
  inputGroup: {
    gap: 4,
    marginBottom: 12,
  },
  inputLabel: {
    fontSize: 11,
    fontWeight: "700",
    color: colors.textMuted,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  textInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 2,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    backgroundColor: colors.field,
    color: colors.text,
  },
  tabRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  tabBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 2,
    paddingVertical: 10,
    alignItems: "center",
    backgroundColor: colors.card,
  },
  tabBtnActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  tabBtnText: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.text,
  },
  tabBtnTextActive: {
    color: "#fff",
    fontWeight: "700",
  },
});
