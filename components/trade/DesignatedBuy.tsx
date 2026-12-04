"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { normalizeTicker } from "@/lib/engine/classify";
import type { SecurityMatch } from "@/lib/quotes/parse";
import { suggestSecurities } from "@/lib/server/actions";
import {
  acknowledgeDesignatedBuy,
  lookupDesignatedBuy,
  quoteDesignatedBuy,
  runDesignatedBuy,
  stageDesignatedBuy,
} from "@/lib/server/designated-actions";
import {
  INSTRUMENTS,
  TradeError,
  describeDesignated,
  designatedOrder,
  formatTradeWon,
  isInstrument,
  orderStateLabel,
  type DesignatedDesk,
  type DesignatedOrderView,
} from "@/lib/trade/designated";

const fieldClass =
  "h-12 w-full rounded-2xl bg-[#f2f4f6] px-4 text-[16px] font-semibold text-[#191f28] outline-none ring-[#3182f6] placeholder:font-medium placeholder:text-[#b0b8c1] focus:ring-2";

type Quote = {
  code: string;
  name: string;
  instrument: string;
  price: string;
  tradedAt: string | null;
  lower: number;
  upper: number;
};

type Confirm = {
  token: string;
  code: string;
  instrument: string;
  percent: string;
  quantity: number;
  name: string;
  summary: string;
};

export function DesignatedBuy({ desk }: { desk: DesignatedDesk }) {
  const [orders, setOrders] = useState(desk.orders);
  const [market, setMarket] = useState(desk.market);
  const [code, setCode] = useState("");
  const [instrument, setInstrument] = useState("stock");
  const [percent, setPercent] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [mode, setMode] = useState<"paper" | "live">("paper");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [preview, setPreview] = useState("");
  const [message, setMessage] = useState<string | null>(desk.notice);
  const [failed, setFailed] = useState(Boolean(desk.notice));
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [detail, setDetail] = useState<DesignatedOrderView | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [checked, setChecked] = useState(false);
  const [codeActive, setCodeActive] = useState(false);
  const [picked, setPicked] = useState<SecurityMatch | null>(null);
  const [suggestions, setSuggestions] = useState<SecurityMatch[]>([]);
  const [suggestStatus, setSuggestStatus] = useState<"idle" | "loading" | "done">("idle");
  const [pending, start] = useTransition();
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listId = "trade-code-suggestions";
  const pickedNow = picked != null && normalizeTicker(picked.code) === normalizeTicker(code);

  useEffect(() => {
    if (picked && normalizeTicker(picked.code) !== normalizeTicker(code)) setPicked(null);
  }, [code, picked]);

  useEffect(() => {
    if (!codeActive) return;
    const text = code.trim();
    if (text.length < 2 || pickedNow) {
      setSuggestions([]);
      setSuggestStatus("idle");
      return;
    }
    setSuggestions([]);
    setSuggestStatus("loading");
    let cancelled = false;
    const timer = setTimeout(() => {
      suggestSecurities(text)
        .then((rows) => {
          if (cancelled) return;
          setSuggestions(rows);
          setSuggestStatus("done");
        })
        .catch(() => {
          if (cancelled) return;
          setSuggestions([]);
          setSuggestStatus("done");
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code, codeActive, pickedNow]);

  function chooseCode(match: SecurityMatch) {
    setPicked(match);
    setSuggestions([]);
    setSuggestStatus("idle");
    setCode(match.code);
  }

  const showCodeList = codeActive && !pickedNow && (suggestStatus === "loading" || suggestStatus === "done");

  useEffect(() => {
    setOrders(desk.orders);
    setMarket(desk.market);
  }, [desk]);

  function show(text: string, error: boolean) {
    setFailed(error);
    setMessage(text);
  }

  function shares(): number {
    return Number(quantity);
  }

  return (
    <>
      <section className="rounded-[22px] bg-white px-5 py-5">
        <p className="text-[13px] leading-5 text-[#6b7684]">
          기본 실행은 조건 확인만입니다. 실제 주문은 토스증권 종합매매 계좌로 당일 지정가 매수를 한 번 전송합니다. 응답이 불확실하면 다시 보내지 않습니다.
        </p>
        {market ? <p className="mt-3 text-[13px] font-semibold text-[#4e5968]">{market}</p> : null}
        {!desk.ready ? (
          <Link href="/settings" className="mt-3 inline-flex text-[14px] font-semibold text-[#3182f6]">
            설정에서 토스증권 키 저장
          </Link>
        ) : null}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="col-span-2 grid gap-1.5">
            <label className="grid gap-1.5" htmlFor="trade-code">
              <span className="text-[13px] font-semibold text-[#4e5968]">종목명</span>
              <input
                id="trade-code"
                value={picked && pickedNow ? picked.name : code}
                onChange={(event) => {
                  setPicked(null);
                  setCode(event.target.value);
                }}
                onFocus={() => {
                  if (hideTimer.current) clearTimeout(hideTimer.current);
                  setCodeActive(true);
                }}
                onBlur={() => {
                  hideTimer.current = setTimeout(() => setCodeActive(false), 200);
                }}
                placeholder="종목명 또는 코드"
                autoComplete="off"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showCodeList}
                aria-controls={listId}
                className={fieldClass}
              />
            </label>
            {picked && pickedNow ? <p className="px-1 text-[12px] font-medium text-[#8b95a1]">{picked.code}</p> : null}
            {showCodeList ? (
              <div id={listId} className="overflow-hidden rounded-2xl border border-[#e5e8eb] bg-white">
                {suggestStatus === "loading" ? <p className="px-4 py-3 text-[14px] text-[#8b95a1]">찾는 중</p> : null}
                {suggestStatus === "done" && suggestions.length === 0 ? (
                  <p className="px-4 py-3 text-[14px] text-[#8b95a1]">해당하는 종목이 없습니다.</p>
                ) : null}
                {suggestions.length > 0 ? (
                  <ul className="max-h-60 overflow-y-auto">
                    {suggestions.map((match) => (
                      <li key={match.code}>
                        <button
                          type="button"
                          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[#f2f4f6]"
                          onPointerDown={(event) => {
                            event.preventDefault();
                            chooseCode(match);
                          }}
                        >
                          <span className="min-w-0 truncate text-[15px] font-semibold text-[#191f28]">{match.name}</span>
                          <span className="shrink-0 text-[13px] font-medium text-[#8b95a1]">{match.code}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold text-[#4e5968]">종목 유형</span>
            <select value={instrument} onChange={(event) => setInstrument(event.target.value)} className={fieldClass}>
              {INSTRUMENTS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold text-[#4e5968]">수량 (주)</span>
            <input value={quantity} onChange={(event) => setQuantity(event.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" className={fieldClass} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold text-[#4e5968]">현재가 대비 (%)</span>
            <input value={percent} onChange={(event) => setPercent(event.target.value)} placeholder="-2 또는 +1.5" className={fieldClass} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-semibold text-[#4e5968]">실행</span>
            <select value={mode} onChange={(event) => setMode(event.target.value === "live" ? "live" : "paper")} className={fieldClass}>
              <option value="paper">조건 확인만</option>
              <option value="live">실제 지정가 매수</option>
            </select>
          </label>
        </div>
        <p className="mt-3 text-[13px] leading-5 text-[#8b95a1]">
          {quote ? `${quote.name} · 현재가 ${formatTradeWon(quote.price)} · 체결 ${quote.tradedAt ?? "시각 없음"} · 하한가 ${quote.lower.toLocaleString("ko-KR")}원 · 상한가 ${quote.upper.toLocaleString("ko-KR")}원` : "현재가 조회는 참고입니다. 체결 시각이 2분을 지나도 가격은 보여 줍니다. 주문은 최근 2분 이내 체결이 있을 때만 계산합니다."}
        </p>
        {preview ? <p className="mt-2 text-[13px] leading-5 text-[#4e5968]">{preview}</p> : null}
        <p className="mt-2 text-[13px] leading-5 text-[#8b95a1]">
          마이너스면 실행 시점 현재가보다 낮은 지정가이고, 그 가격까지 내려와야 체결됩니다. 플러스면 현재가보다 높은 지정가라서 그 가격 이하의 매도호가가 있으면 체결될 수 있습니다.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={pending || !desk.ready}
            onClick={() => {
              setPreview("");
              start(async () => {
                const result = await quoteDesignatedBuy(code, instrument);
                show(result.message, !result.ok);
                if (!result.ok) return;
                setMarket(result.quote.market);
                setQuote(result.quote);
              });
            }}
            className="inline-flex h-11 items-center rounded-xl bg-[#3182f6] px-4 text-[15px] font-semibold text-white disabled:opacity-50"
          >
            현재가 조회
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (!quote || quote.code !== code.trim() || quote.instrument !== instrument || !isInstrument(instrument)) {
                show("참고 가격을 보려면 먼저 이 종목의 현재가를 조회해 주세요.", true);
                setPreview("");
                return;
              }
              try {
                const plan = designatedOrder({
                  price: quote.price,
                  percent,
                  quantity: shares(),
                  instrument,
                  lower: quote.lower,
                  upper: quote.upper,
                });
                setPreview(describeDesignated(plan));
                show("조회해 둔 현재가로 계산했습니다. 주문은 실행 시점 가격을 다시 씁니다.", false);
              } catch (error) {
                setPreview("");
                show(error instanceof TradeError ? error.message : "지정가를 계산하지 못했습니다.", true);
              }
            }}
            className="inline-flex h-11 items-center rounded-xl bg-[#f2f4f6] px-4 text-[15px] font-semibold text-[#4e5968] disabled:opacity-50"
          >
            지정가 계산
          </button>
          <button
            type="button"
            disabled={pending || !desk.ready}
            onClick={() => {
              const request = { code, instrument, percent, quantity: shares() };
              start(async () => {
                if (mode === "paper") {
                  const result = await runDesignatedBuy({ ...request, mode: "paper" });
                  show(result.message, !result.ok);
                  setOrders(result.orders);
                  return;
                }
                const staged = await stageDesignatedBuy(request);
                show(staged.message, !staged.ok);
                if (!staged.ok) return;
                setMarket(staged.stage.market);
                setConfirm({
                  token: staged.stage.token,
                  code: request.code,
                  instrument: request.instrument,
                  percent: request.percent,
                  quantity: request.quantity,
                  name: staged.stage.name,
                  summary: staged.stage.summary,
                });
              });
            }}
            className="inline-flex h-11 items-center rounded-xl bg-[#191f28] px-4 text-[15px] font-semibold text-white disabled:opacity-50"
          >
            매수 실행
          </button>
        </div>
        {message ? (
          <p role="alert" className={`mt-3 text-[13px] font-medium leading-5 ${failed ? "text-[#f04452]" : "text-[#4e5968]"}`}>
            {message}
          </p>
        ) : null}
      </section>

      <section className="rounded-[22px] bg-white px-5 py-5">
        <h2 className="text-[16px] font-bold text-[#191f28]">주문 기록</h2>
        {orders.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#8b95a1]">주문 기록이 없습니다.</p>
        ) : (
          <ul className="mt-2">
            {orders.map((row) => (
              <li key={row.id} className="border-b border-[#f2f4f6] py-3 last:border-b-0">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-[13px] leading-5 font-medium text-[#191f28]">
                    {row.createdLabel} · {row.name} {row.code} · {row.percent}% · {row.quantity}주 · 지정가 {row.limitPrice.toLocaleString("ko-KR")}원 · {row.mode === "paper" ? "조건 확인만" : "실제 매수"} · {orderStateLabel(row.state)}
                  </p>
                  {row.state === "submitted" || row.state === "unknown" || row.state === "reviewed" ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDetail(row);
                        setLines([]);
                        setChecked(false);
                      }}
                      className="shrink-0 text-[13px] font-semibold text-[#3182f6]"
                    >
                      상세
                    </button>
                  ) : null}
                </div>
                <p className="mt-1 text-[13px] leading-5 text-[#8b95a1]">{row.detail}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {confirm ? (
        <dialog open className="fixed inset-0 z-30 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center border-0 bg-[#191f28]/40 p-0">
          <div className="w-full max-w-lg rounded-t-[22px] bg-white px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <h2 className="text-[18px] font-bold text-[#191f28]">실제 지정가 매수</h2>
            <p className="mt-2 text-[15px] font-semibold text-[#191f28]">
              {confirm.name} {confirm.code}
            </p>
            <p className="mt-2 text-[14px] leading-6 text-[#4e5968]">{confirm.summary}</p>
            <p className="mt-2 text-[13px] leading-5 text-[#8b95a1]">방금 조회한 현재가에 퍼센트를 적용한 지정가입니다. 이 가격으로 한 번 전송합니다. 10초가 지나면 다시 실행해 주세요.</p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setConfirm(null)} className="h-12 rounded-2xl bg-[#f2f4f6] text-[15px] font-semibold text-[#4e5968]">
                닫기
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  const current = confirm;
                  start(async () => {
                    const result = await runDesignatedBuy({
                      code: current.code,
                      instrument: current.instrument,
                      percent: current.percent,
                      quantity: current.quantity,
                      mode: "live",
                      stageToken: current.token,
                    });
                    setConfirm(null);
                    show(result.message, !result.ok);
                    setOrders(result.orders);
                  });
                }}
                className="h-12 rounded-2xl bg-[#3182f6] text-[15px] font-semibold text-white disabled:opacity-50"
              >
                주문 전송
              </button>
            </div>
          </div>
        </dialog>
      ) : null}

      {detail ? (
        <dialog open className="fixed inset-0 z-30 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center border-0 bg-[#191f28]/40 p-0">
          <div className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-[22px] bg-white px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <h2 className="text-[18px] font-bold text-[#191f28]">
              {detail.name} {detail.code} · {orderStateLabel(detail.state)}
            </h2>
            <p className="mt-2 text-[14px] leading-6 text-[#4e5968]">{detail.detail}</p>
            <p className="mt-2 text-[13px] leading-5 text-[#8b95a1]">
              기준 현재가 {formatTradeWon(detail.referencePrice)} · {detail.percent}% · 지정가 {detail.limitPrice.toLocaleString("ko-KR")}원 · 금액 {detail.amount.toLocaleString("ko-KR")}원 (수수료 별도)
            </p>
            {detail.orderId ? <p className="mt-2 text-[13px] text-[#4e5968]">주문 ID: {detail.orderId}</p> : null}
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                const id = detail.id;
                start(async () => {
                  const result = await lookupDesignatedBuy(id);
                  show(result.message, !result.ok);
                  setLines(result.ok ? result.lines : []);
                });
              }}
              className="mt-4 inline-flex h-11 items-center rounded-xl bg-[#f2f4f6] px-4 text-[15px] font-semibold text-[#4e5968] disabled:opacity-50"
            >
              주문내역 조회
            </button>
            {lines.length > 0 ? <p className="mt-2 text-[13px] leading-5 whitespace-pre-line text-[#4e5968]">{lines.join("\n")}</p> : null}
            {detail.state === "unknown" ? (
              <label className="mt-4 flex items-start gap-2 text-[14px] leading-6 text-[#191f28]">
                <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} className="mt-1" />
                토스증권 주문내역을 직접 확인했습니다.
              </label>
            ) : null}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setDetail(null)} className="h-12 rounded-2xl bg-[#f2f4f6] text-[15px] font-semibold text-[#4e5968]">
                닫기
              </button>
              {detail.state === "unknown" ? (
                <button
                  type="button"
                  disabled={pending || !checked}
                  onClick={() => {
                    const id = detail.id;
                    start(async () => {
                      const result = await acknowledgeDesignatedBuy(id);
                      show(result.message, !result.ok);
                      setOrders(result.orders);
                      if (result.ok) setDetail(null);
                    });
                  }}
                  className="h-12 rounded-2xl bg-[#3182f6] text-[15px] font-semibold text-white disabled:opacity-50"
                >
                  확인 후 보류 해제
                </button>
              ) : (
                <span />
              )}
            </div>
          </div>
        </dialog>
      ) : null}
    </>
  );
}
