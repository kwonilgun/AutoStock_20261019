"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { INCOME_KIND_LABEL } from "@/lib/engine/history";
import type { Currency } from "@/lib/engine/types";
import { formatGroupedInput } from "@/lib/format";
import { incomeImportKey, isImportedIncomeDate } from "@/lib/income-import";
import { addTossIncomes } from "@/lib/server/actions";
import { loadTossIncomesForImport, type TossIncomeFetch } from "@/lib/server/toss-actions";
import type { TossCashIncome, TossIncomeRange } from "@/lib/toss/income";

type ExistingIncome = {
  date: string;
  kind: string;
  currency: Currency;
  amount: number;
  note: string;
};

type PreviewRow = {
  kind: "dividend" | "interest";
  market: "KR" | "US";
  date: string;
  currency: Currency;
  amount: string;
  note: string;
  include: boolean;
};

const KINDS = ["dividend", "interest"] as const;

function amountText(amount: number): string {
  return formatGroupedInput(String(amount));
}

function parsedAmount(value: string): number {
  return Number(value.replace(/,/g, "").replace(/−/g, "-").trim());
}

function previewRows(items: TossCashIncome[], existing: ExistingIncome[]): PreviewRow[] {
  const taken = new Set(existing.map((item) => incomeImportKey(item)));
  return items.map((income) => ({
    kind: income.kind,
    market: income.market,
    date: income.date,
    currency: income.currency,
    amount: amountText(income.amount),
    note: income.note,
    include: !taken.has(incomeImportKey(income)),
  }));
}

export function TossIncome({
  open,
  range,
  periodLabel,
  existing,
  onClose,
  onSaved,
  onManual,
  onCapture,
}: {
  open: boolean;
  range: TossIncomeRange;
  periodLabel: string;
  existing: ExistingIncome[];
  onClose: () => void;
  onSaved: (message: string, focusDate?: string) => void;
  onManual: () => void;
  onCapture: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const existingRef = useRef(existing);
  existingRef.current = existing;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [fallback, setFallback] = useState<Exclude<TossIncomeFetch, { status: "ready" }> | null>(null);
  const [replace, setReplace] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setRows(null);
    setError(null);
    setFallback(null);
    setTruncated(false);
    setReplace(false);
    setBusy(`토스에서 ${periodLabel} 배당과 이자를 가져오는 중`);
    void (async () => {
      try {
        const result = await loadTossIncomesForImport(range);
        if (cancelled) return;
        if (result.status === "ready") {
          setRows(previewRows(result.items, existingRef.current));
          setTruncated(result.truncated);
          return;
        }
        setFallback(result);
      } catch {
        if (!cancelled) setFallback({ status: "unavailable", message: "토스증권에 연결하지 못했습니다." });
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, range, periodLabel]);

  function close() {
    setRows(null);
    setError(null);
    setFallback(null);
    setBusy(null);
    setTruncated(false);
    setReplace(false);
    onClose();
  }

  function updateRow(index: number, patch: Partial<PreviewRow>) {
    setRows((current) => (current ? current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)) : current));
  }

  async function confirmSave() {
    if (!rows) return;
    const chosen = rows.filter((row) => row.include);
    if (chosen.length === 0) {
      setError("등록할 배당이나 이자를 골라 주세요.");
      return;
    }
    setError(null);
    setBusy("저장하는 중");
    const ready: {
      date: string;
      kind: "dividend" | "interest";
      currency: Currency;
      amount: number;
      note: string;
    }[] = [];
    const failures: string[] = [];
    let skipped = 0;
    let focusDate = "";
    for (const row of chosen) {
      const amount = parsedAmount(row.amount);
      const label = row.note || INCOME_KIND_LABEL[row.kind];
      if (!isImportedIncomeDate(row.date)) {
        failures.push(`${label}: 날짜를 입력해 주세요.`);
        continue;
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        failures.push(`${label}: 0보다 큰 금액을 입력해 주세요.`);
        continue;
      }
      const duplicate = existingRef.current.some(
        (item) =>
          incomeImportKey(item) ===
          incomeImportKey({ date: row.date, kind: row.kind, currency: row.currency, amount, note: row.note }),
      );
      if (duplicate && !replace) {
        skipped += 1;
        continue;
      }
      if (row.date > focusDate) focusDate = row.date;
      ready.push({
        date: row.date,
        kind: row.kind,
        currency: row.currency,
        amount,
        note: row.note.trim(),
      });
    }
    if (ready.length === 0) {
      setBusy(null);
      setError(failures[0] || (skipped > 0 ? "이미 있는 수익은 건너뛰었습니다. 또 기록하려면 아래 확인을 켜 주세요." : "저장하지 못했습니다."));
      return;
    }
    const result = await addTossIncomes({ rows: ready });
    setBusy(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const parts = [result.message || `${ready.length}개를 기록했습니다.`];
    if (skipped > 0) parts.push(`이미 있는 ${skipped}개는 그대로 두었습니다.`);
    if (failures.length > 0) parts.push(`${failures.length}개는 저장하지 못했습니다.`);
    onSaved(parts.join(" "), focusDate || undefined);
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="toss-income-title"
      className="fixed inset-auto top-1/2 left-1/2 m-0 max-h-[88dvh] w-[min(100%-2rem,32rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[22px] border-0 bg-white p-5 text-[#191f28] shadow-[0_16px_48px_rgba(25,31,40,0.18)] backdrop:bg-[#191f28]/40"
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onClose={close}
    >
      <div className="flex items-start justify-between gap-3">
        <h2 id="toss-income-title" className="text-[17px] font-bold text-[#191f28]">
          토스에서 가져오기
        </h2>
        <button type="button" className="shrink-0 text-[14px] font-semibold text-[#4e5968]" onClick={close}>
          닫기
        </button>
      </div>

      {busy && !rows ? <p className="mt-3 text-[14px] leading-5 text-[#4e5968]">{busy}</p> : null}

      {fallback ? (
        <div className="mt-3">
          {fallback.status === "unconfigured" ? (
            <p className="text-[14px] leading-6 text-[#4e5968]">
              <Link href="/settings" className="font-semibold text-[#3182f6]">
                설정
              </Link>
              에 토스증권 키가 없습니다. 키를 저장하면 다음에 배당과 이자를 가져옵니다. 판매 수익은 직접 입력합니다.
            </p>
          ) : null}
          {fallback.status === "empty" ? (
            <p className="text-[14px] leading-6 text-[#4e5968]">
              {periodLabel}에 토스 계좌에서 가져온 배당과 이자가 없습니다. 판매 수익은 직접 입력해 주세요.
            </p>
          ) : null}
          {fallback.status === "unavailable" ? (
            <p className="text-[14px] leading-6 text-[#4e5968]">{fallback.message} 직접 입력할 수 있습니다.</p>
          ) : null}
          <div className="mt-4 grid gap-2">
            <button type="button" onClick={onManual} className="h-12 rounded-2xl bg-[#3182f6] text-[15px] font-bold text-white">
              직접 입력
            </button>
            <button type="button" onClick={onCapture} className="h-12 rounded-2xl bg-[#f2f4f6] text-[15px] font-bold text-[#191f28]">
              화면 캡처로 가져오기
            </button>
          </div>
        </div>
      ) : null}

      {rows ? (
        <div className="mt-4 flex flex-col gap-3">
          <p className="text-[13px] leading-5 text-[#4e5968]">
            {periodLabel}의 국내와 미국 배당·이자입니다. 금액은 세금을 뺀 실수령액이고, 날짜는 결제일입니다. 달러는 그 거래에 적힌 환율로 원화로 바꿔 두므로 이후 환율이 바뀌어도 금액이 그대로입니다. 국내 주식이 입금으로 내려온 배당도 포함합니다. 국채가 만기되어 들어온 돈에서는 매수 금액을 뺀 차익만, 만기 환율의 원화 이자로 넣습니다. 이 기간보다 먼저 산 국채는 매수 금액을 모르면 차익을 넣지 않습니다. 배당이 아닌 입금은 체크를 빼 주세요. 이미 있는 기록은 빼 두었습니다. 판매 수익은 추가에서 번 금액을 직접 입력합니다.
          </p>
          {truncated ? (
            <p className="text-[13px] leading-5 text-[#8b95a1]">배당과 이자가 많아 최근 내역만 가져왔습니다.</p>
          ) : null}
          {rows.map((row, index) => {
            const amount = parsedAmount(row.amount);
            const duplicate =
              Number.isFinite(amount) &&
              existing.some(
                (item) =>
                  incomeImportKey(item) ===
                  incomeImportKey({ date: row.date, kind: row.kind, currency: row.currency, amount, note: row.note }),
              );
            return (
              <div key={`${row.date}-${row.kind}-${row.note}-${index}`} className="rounded-2xl bg-[#f2f4f6] px-3 py-3">
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#3182f6]"
                    checked={row.include}
                    onChange={(event) => updateRow(index, { include: event.target.checked })}
                  />
                  <span className="text-[14px] font-bold text-[#191f28]">
                    {INCOME_KIND_LABEL[row.kind]} · {row.market === "KR" ? "국내" : "미국"}
                  </span>
                </label>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <label className="grid gap-1">
                    <span className="text-[12px] font-medium text-[#8b95a1]">종류</span>
                    <select
                      value={row.kind}
                      onChange={(event) => updateRow(index, { kind: event.target.value as PreviewRow["kind"] })}
                      className="h-10 rounded-xl bg-white px-3 text-[13px] font-semibold outline-none ring-[#3182f6] focus:ring-2"
                    >
                      {KINDS.map((kind) => (
                        <option key={kind} value={kind}>
                          {INCOME_KIND_LABEL[kind]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-1">
                    <span className="text-[12px] font-medium text-[#8b95a1]">날짜</span>
                    <input
                      type="date"
                      value={row.date}
                      onChange={(event) => updateRow(index, { date: event.target.value })}
                      className="h-10 rounded-xl bg-white px-3 text-[13px] font-semibold outline-none ring-[#3182f6] focus:ring-2"
                    />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-[12px] font-medium text-[#8b95a1]">통화</span>
                    <select
                      value={row.currency}
                      onChange={(event) => updateRow(index, { currency: event.target.value as Currency })}
                      className="h-10 rounded-xl bg-white px-3 text-[13px] font-semibold outline-none ring-[#3182f6] focus:ring-2"
                    >
                      <option value="KRW">원</option>
                      <option value="USD">달러</option>
                    </select>
                  </label>
                  <label className="grid gap-1">
                    <span className="text-[12px] font-medium text-[#8b95a1]">금액</span>
                    <input
                      value={row.amount}
                      inputMode="decimal"
                      onChange={(event) => updateRow(index, { amount: event.target.value })}
                      className="h-10 rounded-xl bg-white px-3 text-[14px] font-semibold outline-none ring-[#3182f6] focus:ring-2"
                    />
                  </label>
                </div>
                <label className="mt-2 grid gap-1">
                  <span className="text-[12px] font-medium text-[#8b95a1]">종목</span>
                  <input
                    value={row.note}
                    maxLength={40}
                    onChange={(event) => updateRow(index, { note: event.target.value })}
                    placeholder="예: JEPI, 005930"
                    className="h-10 rounded-xl bg-white px-3 text-[13px] font-semibold outline-none ring-[#3182f6] placeholder:font-medium placeholder:text-[#b0b8c1] focus:ring-2"
                  />
                </label>
                {row.currency === "USD" ? (
                  <p className="mt-2 text-[12px] leading-4 text-[#8b95a1]">이 건에는 결제일 환율이 없어 지금 저장된 환율로 원화에 넣습니다.</p>
                ) : null}
                {duplicate ? (
                  <p className="mt-2 text-[12px] leading-4 text-[#8b95a1]">이미 기록된 수익입니다. 아래를 켜야 한 번 더 기록합니다.</p>
                ) : null}
              </div>
            );
          })}
          <label className="flex items-center gap-2 text-[13px] font-semibold text-[#191f28]">
            <input type="checkbox" className="h-4 w-4 accent-[#3182f6]" checked={replace} onChange={(event) => setReplace(event.target.checked)} />
            이미 있는 수익도 또 기록합니다
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={close}
              className="h-12 rounded-2xl bg-[#f2f4f6] text-[15px] font-bold text-[#4e5968] disabled:opacity-60"
            >
              취소
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={confirmSave}
              className="h-12 rounded-2xl bg-[#3182f6] text-[15px] font-bold text-white disabled:opacity-60"
            >
              {busy || "확인하고 등록"}
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 text-[13px] font-medium leading-5 text-[#f04452]">
          {error}
        </p>
      ) : null}
    </dialog>
  );
}
