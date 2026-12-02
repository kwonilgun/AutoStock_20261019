"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  HoldingImportRows,
  applyRowPatch,
  saveChosenHoldings,
  type PreviewRow,
} from "@/components/portfolio/holding-import-shared";
import type { HeldPosition } from "@/lib/holdings-import";
import { loadBrokerHoldingsForImport, type BrokerImportFetch } from "@/lib/server/broker-actions";
import { tossPreviewRows } from "@/lib/toss/import";

const LEAD =
  "저장한 증권사에서 읽은 종목입니다. 토스, 한국투자증권, KB증권에 같은 종목이 있으면 수량을 합칩니다. 새 종목은 추가하고, 수량이나 1주 평균금액이 다른 종목만 바꿉니다. 같은 값은 그대로 둡니다. 현금과 펀드는 바꾸지 않습니다. 현재가는 저장하지 않습니다.";

function previewRows(items: Extract<BrokerImportFetch, { status: "ready" }>["items"], held: HeldPosition[]): PreviewRow[] {
  return tossPreviewRows(items, held).map((row) => ({
    name: row.name,
    quantity: row.quantity,
    avgPrice: row.avgPrice,
    currentPrice: row.currentPrice,
    matches: [{ code: row.ticker, name: row.name, market: row.market }],
    ticker: row.ticker,
    include: row.include,
  }));
}

export function TossImport({
  open,
  held,
  pickEnabled,
  onClose,
  onSaved,
  onManual,
  onCapture,
}: {
  open: boolean;
  held: HeldPosition[];
  pickEnabled: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  onManual: () => void;
  onCapture: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const heldRef = useRef(held);
  heldRef.current = held;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<PreviewRow[] | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [fallback, setFallback] = useState<Exclude<BrokerImportFetch, { status: "ready" }> | null>(null);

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
    setNotices([]);
    setFallback(null);
    setBusy("보유 종목을 가져오는 중");
    void (async () => {
      try {
        const result = await loadBrokerHoldingsForImport();
        if (cancelled) return;
        if (result.status === "ready") {
          setNotices(result.notices);
          setRows(previewRows(result.items, heldRef.current));
          return;
        }
        setNotices(result.status === "empty" ? result.notices : []);
        setFallback(result);
      } catch {
        if (!cancelled) setFallback({ status: "unavailable", message: "증권사에 연결하지 못했습니다." });
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  function close() {
    setRows(null);
    setError(null);
    setNotices([]);
    setFallback(null);
    setBusy(null);
    onClose();
  }

  async function confirmSave() {
    if (!rows) return;
    setError(null);
    setBusy("저장하는 중");
    const result = await saveChosenHoldings(rows, heldRef.current, { trustAverage: true });
    setBusy(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onSaved(result.message);
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="broker-import-title"
      className="fixed inset-auto top-1/2 left-1/2 m-0 max-h-[88dvh] w-[min(100%-2rem,32rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[22px] border-0 bg-white p-5 text-[#191f28] shadow-[0_16px_48px_rgba(25,31,40,0.18)] backdrop:bg-[#191f28]/40"
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onClose={close}
    >
      <div className="flex items-start justify-between gap-3">
        <h2 id="broker-import-title" className="text-[17px] font-bold text-[#191f28]">
          자동으로 가져오기
        </h2>
        <button type="button" className="shrink-0 text-[14px] font-semibold text-[#4e5968]" onClick={close}>
          닫기
        </button>
      </div>

      {busy && !rows ? <p className="mt-3 text-[14px] leading-5 text-[#4e5968]">{busy}</p> : null}
      {notices.length > 0 ? (
        <p className="mt-3 text-[13px] font-medium leading-5 text-[#f04452]">{notices.join(" ")}</p>
      ) : null}

      {fallback ? (
        <div className="mt-3">
          {fallback.status === "unconfigured" ? (
            <p className="text-[14px] leading-6 text-[#4e5968]">
              <Link href="/settings" className="font-semibold text-[#3182f6]">
                설정
              </Link>
              에 토스증권, 한국투자증권 또는 KB증권 키가 없습니다. 키를 저장하면 다음에 자동으로 가져옵니다. 지금은 직접 입력할 수 있습니다.
            </p>
          ) : null}
          {fallback.status === "empty" ? (
            <p className="text-[14px] leading-6 text-[#4e5968]">
              가져온 보유 종목이 없습니다. 현금과 펀드는 직접 입력해 주세요.
            </p>
          ) : null}
          {fallback.status === "unavailable" ? (
            <p className="text-[14px] leading-6 text-[#4e5968]">{fallback.message} 직접 입력할 수 있습니다.</p>
          ) : null}
          <div className="mt-4 grid gap-2">
            <button type="button" onClick={onManual} className="h-12 rounded-2xl bg-[#3182f6] text-[15px] font-bold text-white">
              직접 입력
            </button>
            {pickEnabled ? (
              <button
                type="button"
                onClick={onCapture}
                className="h-12 rounded-2xl bg-[#f2f4f6] text-[15px] font-bold text-[#191f28]"
              >
                화면 캡처로 가져오기
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {rows ? (
        <HoldingImportRows
          rows={rows}
          held={held}
          busy={busy}
          trustAverage
          fixedCode
          priceLabel="현재가"
          lead={LEAD}
          onUpdate={(index, patch) =>
            setRows((current) => (current ? applyRowPatch(current, heldRef.current, index, patch, true) : current))
          }
          onClose={close}
          onConfirm={confirmSave}
        />
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 text-[13px] font-medium leading-5 text-[#f04452]">
          {error}
        </p>
      ) : null}
    </dialog>
  );
}
