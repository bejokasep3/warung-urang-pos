"use client";

import * as XLSX from "xlsx";

export type DayRow = {
  day: string; // "YYYY-MM-DD"
  warung_omset: number;
  warung_tx: number;
  konter_omset: number;
  konter_profit: number;
  konter_tx: number;
  warung_expense: number;
  konter_expense: number;
  warung_setoran: number;
  konter_setoran: number;
  warung_opening: number | null;
  warung_closing: number | null;
  konter_opening: number | null;
  konter_closing: number | null;
};

export type CashBookDay = {
  day: string; // "YYYY-MM-DD"
  opening: number;
  cash_in: number;
  cash_out: number;
  closing: number;
};

export type ReconData = {
  setoran: number;
  bpk: number;
  karyawan: number;
  pinjaman: number;
  sisa: number;
  setbpk: number;
  tf: number;
  kary2: number;
  sisa2: number;
  catatan: string;
};

export type ReportXlsxParams = {
  branchName: string;
  branchCode: string;
  year: number;
  month: number;
  marginPct: number;
  rows: DayRow[];
  konterCashBook: CashBookDay[];
  warungCashBook: CashBookDay[];
  recon: ReconData;
};

const MONTH_NAMES = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

const MONTH_SHORT = [
  "JAN", "FEB", "MAR", "APR", "MEI", "JUN",
  "JUL", "AGU", "SEP", "OKT", "NOV", "DES",
];

function numFmt(n: number): number {
  return Math.round(n);
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function weekOf(day: number): number {
  if (day <= 7) return 1;
  if (day <= 14) return 2;
  if (day <= 21) return 3;
  return 4;
}

export function buildReportWorkbook(params: ReportXlsxParams): void {
  const { branchName, branchCode, year, month, marginPct, rows, konterCashBook, warungCashBook, recon } = params;
  const totalDays = daysInMonth(year, month);
  const periodLabel = `${MONTH_NAMES[month - 1]} ${year}`;
  const filename = `LAP-${branchCode.toUpperCase()}-${MONTH_SHORT[month - 1]}-${String(year).slice(2)}.xlsx`;

  const byDay: Record<number, DayRow> = {};
  for (const r of rows) {
    const d = new Date(r.day);
    byDay[d.getDate()] = r;
  }

  const byCashDay: Record<number, CashBookDay> = {};
  for (const r of konterCashBook) {
    const d = new Date(r.day);
    byCashDay[d.getDate()] = r;
  }

  const byWarungCashDay: Record<number, CashBookDay> = {};
  for (const r of warungCashBook) {
    const d = new Date(r.day);
    byWarungCashDay[d.getDate()] = r;
  }

  const NUM_FMT = "#,##0";

  // ── Sheet 1: RAPI ──────────────────────────────────────────────────────────
  // Konter side: cash-flow (KAS MASUK / KAS KELUAR) dari cash_mutations
  const rapiData: (string | number)[][] = [];

  rapiData.push([`LAPORAN BULANAN — ${branchName.toUpperCase()}`]);
  rapiData.push([`Periode: ${periodLabel}`]);
  rapiData.push([`Margin Warung: ${marginPct}%`]);
  rapiData.push([]);
  rapiData.push([
    "TGL",
    "W-PEMASUKAN", "W-PENGELUARAN", "W-SALDO AKHIR",
    "K-OMSET", "K-BELANJA", "K-LABA",
  ]);

  let totalWarungOmset = 0, totalWarungExpense = 0, totalWarungSetoran = 0;
  let totalKonterLaba = 0;
  let totalKonterIn = 0, totalKonterOut = 0;
  let totalWarungIn = 0, totalWarungOut = 0;
  let activeDays = 0;

  for (let d = 1; d <= totalDays; d++) {
    const r = byDay[d];
    const ck = byCashDay[d];
    const wk = byWarungCashDay[d];
    const wo = r ? r.warung_omset : 0;
    const we = r ? r.warung_expense : 0;
    const ws = r ? r.warung_setoran : 0;
    const wi = wk ? wk.cash_in : 0;
    const wo2 = wk ? wk.cash_out : 0;
    const wz = wk ? wk.closing : 0;
    const ki = ck ? ck.cash_in : 0;
    const ko = ck ? ck.cash_out : 0;
    const kl = ck ? ck.opening : 0;
    if (wo > 0 || ki > 0 || kl > 0 || wi > 0) activeDays++;
    totalWarungOmset += wo;
    totalWarungExpense += we;
    totalWarungSetoran += ws;
    totalWarungIn += wi;
    totalWarungOut += wo2;
    totalKonterIn += ki;
    totalKonterOut += ko;
    totalKonterLaba += kl;
    rapiData.push([d, numFmt(wi), numFmt(wo2), numFmt(wz), numFmt(ki), numFmt(ko), numFmt(kl)]);
  }

  rapiData.push([]);
  const labaWarung = totalWarungOmset * (marginPct / 100);
  const totalLaba = labaWarung + totalKonterLaba;
  const totalSetoran = totalWarungSetoran;

  rapiData.push(["W-PEMASUKAN", numFmt(totalWarungIn), "", "", "", "", ""]);
  rapiData.push(["W-PENGELUARAN", "", numFmt(totalWarungOut), "", "", "", ""]);
  rapiData.push([`OMSET WARUNG (ref)`, numFmt(totalWarungOmset), "", "", "", "", ""]);
  rapiData.push([`LABA WARUNG (${marginPct}%)`, numFmt(labaWarung), "", "", "", "", ""]);
  rapiData.push(["OMSET KONTER", "", "", "", numFmt(totalKonterIn), "", ""]);
  rapiData.push(["BELANJA KONTER", "", "", "", "", numFmt(totalKonterOut), ""]);
  rapiData.push(["LABA KONTER", "", "", "", "", "", numFmt(totalKonterLaba)]);
  rapiData.push(["TOTAL LABA (warung+konter)", numFmt(totalLaba), "", "", "", "", ""]);
  rapiData.push(["SETORAN WARUNG", numFmt(totalSetoran), "", "", "", "", ""]);
  rapiData.push(["AVG HARIAN (hari aktif)", activeDays > 0 ? numFmt(totalWarungOmset / activeDays) : 0, "", "", "", "", ""]);

  const wsRapi = XLSX.utils.aoa_to_sheet(rapiData);
  wsRapi["!cols"] = [
    { wch: 6 }, { wch: 16 }, { wch: 16 }, { wch: 16 },
    { wch: 16 }, { wch: 16 }, { wch: 16 },
  ];

  const rapiHeaderRow = 5;
  for (let d = 1; d <= totalDays; d++) {
    const row = rapiHeaderRow + d;
    ["B", "C", "D", "E", "F", "G"].forEach((col) => {
      const cellRef = `${col}${row}`;
      if (wsRapi[cellRef]) wsRapi[cellRef].z = NUM_FMT;
    });
  }

  // ── Sheet 2: FORMAT-LAMA ───────────────────────────────────────────────────
  type AoaRow = (string | number)[];
  const lData: AoaRow[] = [];

  lData.push([`LAP ${branchName.toUpperCase()} — ${periodLabel}`]);
  lData.push([]);

  const weeks: { label: string; days: number[] }[] = [
    { label: "M1", days: [] }, { label: "M2", days: [] },
    { label: "M3", days: [] }, { label: "M4", days: [] },
  ];
  for (let d = 1; d <= totalDays; d++) weeks[weekOf(d) - 1].days.push(d);

  type WeekStat = { warungOmset: number; konterLaba: number; konterIn: number; konterOut: number; warungExpense: number; warungSetoran: number; activeDays: number };
  const weekStats: WeekStat[] = weeks.map((w) => {
    let wo = 0, kl = 0, kin = 0, kout = 0, we = 0, ws = 0, ad = 0;
    for (const d of w.days) {
      const r = byDay[d];
      const ck = byCashDay[d];
      wo += r ? r.warung_omset : 0;
      kin += ck ? ck.cash_in : 0;
      kout += ck ? ck.cash_out : 0;
      kl += ck ? ck.opening : 0;
      we += r ? r.warung_expense : 0;
      ws += r ? r.warung_setoran : 0;
      if (r && (r.warung_omset > 0)) ad++;
    }
    return { warungOmset: wo, konterLaba: kl, konterIn: kin, konterOut: kout, warungExpense: we, warungSetoran: ws, activeDays: ad };
  });

  lData.push(["WARUNG", "", "KONTER", "", "", "RINGKASAN BULAN"]);
  lData.push(["TGL", "OMSET", "TGL", "LABA", "", "MINGGU", "OMSET WARUNG", "LABA KONTER", "TOTAL", "SETORAN WARUNG"]);

  const startDataRow = lData.length;
  const maxWeekLen = Math.max(...weeks.map((w) => w.days.length));

  for (let wi = 0; wi < 4; wi++) {
    const w = weeks[wi];
    const stat = weekStats[wi];
    const grossWarung = stat.warungOmset * (marginPct / 100);
    const avg = stat.activeDays > 0 ? stat.warungOmset / stat.activeDays : 0;

    lData.push([w.label, "", w.label, "", "", w.label, numFmt(stat.warungOmset), numFmt(stat.konterLaba), numFmt(stat.warungOmset + stat.konterLaba), numFmt(stat.warungSetoran)]);

    for (let i = 0; i < maxWeekLen; i++) {
      const d = w.days[i];
      if (d === undefined) {
        lData.push(["", "", "", ""]);
      } else {
        const r = byDay[d];
        const ck = byCashDay[d];
        lData.push([d, r ? numFmt(r.warung_omset) : 0, d, ck ? numFmt(ck.opening) : 0]);
      }
    }

    lData.push(["SUM", numFmt(stat.warungOmset), "SUM", numFmt(stat.konterLaba)]);
    lData.push([`GROSS(${marginPct}%)`, numFmt(grossWarung), "", ""]);
    lData.push(["BELANJA-W", numFmt(stat.warungExpense), "OMSET-K", numFmt(stat.konterIn), "", "", "", "", "", numFmt(stat.warungSetoran)]);
    lData.push(["AVG", numFmt(avg), "BELANJA-K", numFmt(stat.konterOut)]);
    lData.push([]);
  }

  const totalLabaWarung = totalWarungOmset * (marginPct / 100);
  lData.push(["SUM TOTAL", numFmt(totalWarungOmset), "LABA KONTER", numFmt(totalKonterLaba)]);
  lData.push([`GROSS TOTAL (${marginPct}%)`, numFmt(totalLabaWarung), "", ""]);
  lData.push(["TOTAL LABA", numFmt(totalLabaWarung + totalKonterLaba), "", ""]);
  lData.push(["BELANJA WARUNG", numFmt(totalWarungExpense), "OMSET KONTER", numFmt(totalKonterIn)]);
  lData.push(["SETORAN WARUNG", numFmt(totalWarungSetoran), "BELANJA KONTER", numFmt(totalKonterOut)]);
  lData.push(["TOTAL SETORAN WARUNG", numFmt(totalSetoran), "", ""]);
  lData.push([]);

  lData.push(["REKAP KAS"]);
  lData.push(["bpk", recon.bpk > 0 ? numFmt(recon.bpk) : ""]);
  lData.push(["karyawan", recon.karyawan > 0 ? numFmt(recon.karyawan) : ""]);
  lData.push(["pinjaman", recon.pinjaman > 0 ? numFmt(recon.pinjaman) : ""]);
  lData.push(["sisa", recon.sisa > 0 ? numFmt(recon.sisa) : ""]);
  lData.push([]);
  lData.push(["Total", numFmt(recon.bpk + recon.karyawan + recon.pinjaman + recon.sisa)]);
  lData.push([]);
  lData.push(["Setoran", recon.setoran > 0 ? numFmt(recon.setoran) : ""]);
  lData.push(["SETBPK", recon.setbpk > 0 ? numFmt(recon.setbpk) : ""]);
  lData.push([]);
  lData.push(["TRANSFER", recon.tf > 0 ? numFmt(recon.tf) : "", "kary", recon.kary2 > 0 ? numFmt(recon.kary2) : ""]);
  lData.push(["sisa", recon.sisa2 > 0 ? numFmt(recon.sisa2) : ""]);
  if (recon.catatan) lData.push(["Catatan:", recon.catatan]);

  const wsLama = XLSX.utils.aoa_to_sheet(lData);
  wsLama["!cols"] = [
    { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 },
    { wch: 4 }, { wch: 10 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 14 },
  ];

  for (let i = startDataRow; i < lData.length; i++) {
    const row = lData[i];
    if (!row) continue;
    const sheetRow = i + 1;
    if (typeof row[1] === "number") {
      const cellRef = `B${sheetRow}`;
      if (wsLama[cellRef]) wsLama[cellRef].z = NUM_FMT;
    }
    if (typeof row[3] === "number") {
      const cellRef = `D${sheetRow}`;
      if (wsLama[cellRef]) wsLama[cellRef].z = NUM_FMT;
    }
    if (typeof row[6] === "number") {
      const cellRef = `G${sheetRow}`;
      if (wsLama[cellRef]) wsLama[cellRef].z = NUM_FMT;
    }
    if (typeof row[7] === "number") {
      const cellRef = `H${sheetRow}`;
      if (wsLama[cellRef]) wsLama[cellRef].z = NUM_FMT;
    }
    if (typeof row[8] === "number") {
      const cellRef = `I${sheetRow}`;
      if (wsLama[cellRef]) wsLama[cellRef].z = NUM_FMT;
    }
    if (typeof row[9] === "number") {
      const cellRef = `J${sheetRow}`;
      if (wsLama[cellRef]) wsLama[cellRef].z = NUM_FMT;
    }
  }

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsRapi, "RAPI");
  XLSX.utils.book_append_sheet(wb, wsLama, "FORMAT-LAMA");

  XLSX.writeFile(wb, filename);
}
