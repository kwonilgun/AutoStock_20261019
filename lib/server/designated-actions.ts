"use server";

import { revalidatePath } from "next/cache";
import {
  acknowledgeDesignated,
  executeDesignated,
  listCurrentOrders,
  lookupDesignated,
  quoteDesignated,
  stageDesignated,
  type DesignatedQuote,
  type DesignatedStage,
} from "@/lib/server/designated-trade";
import { TradeError, type DesignatedOrderView } from "@/lib/trade/designated";

export type QuoteAction =
  | { ok: true; message: string; quote: DesignatedQuote }
  | { ok: false; message: string };

export type StageAction =
  | { ok: true; message: string; stage: DesignatedStage }
  | { ok: false; message: string };

export type RunAction = {
  ok: boolean;
  message: string;
  orders: DesignatedOrderView[];
};

export type LookupAction =
  | { ok: true; message: string; lines: string[] }
  | { ok: false; message: string };

function failure(error: unknown, fallback: string): string {
  return error instanceof TradeError ? error.message : fallback;
}

export async function quoteDesignatedBuy(code: string, instrument: string): Promise<QuoteAction> {
  try {
    const quote = await quoteDesignated(code, instrument);
    return { ok: true, message: `${quote.name} 현재가를 불러왔습니다. 주문 가격은 매수 실행 시점의 현재가로 다시 계산합니다.`, quote };
  } catch (error) {
    return { ok: false, message: failure(error, "현재가를 조회하지 못했습니다.") };
  }
}

export async function stageDesignatedBuy(input: {
  code: string;
  instrument: string;
  percent: string;
  quantity: number;
}): Promise<StageAction> {
  try {
    const stage = await stageDesignated(input);
    revalidatePath("/trade");
    return { ok: true, message: "매수 실행 시점의 현재가로 지정가를 계산했습니다.", stage };
  } catch (error) {
    return { ok: false, message: failure(error, "현재가를 확인하지 못했습니다.") };
  }
}

export async function runDesignatedBuy(input: {
  code: string;
  instrument: string;
  percent: string;
  quantity: number;
  mode: "paper" | "live";
  stageToken?: string;
}): Promise<RunAction> {
  try {
    const message = await executeDesignated(input);
    revalidatePath("/trade");
    return { ok: true, message, orders: await listCurrentOrders() };
  } catch (error) {
    revalidatePath("/trade");
    return { ok: false, message: failure(error, "주문을 처리하지 못했습니다."), orders: await listCurrentOrders().catch(() => []) };
  }
}

export async function lookupDesignatedBuy(id: string): Promise<LookupAction> {
  try {
    const found = await lookupDesignated(id);
    return { ok: true, message: found.message, lines: found.lines };
  } catch (error) {
    return { ok: false, message: failure(error, "주문내역 조회에 실패했습니다. 토스증권 앱에서 확인해 주세요. 재전송하지 않습니다.") };
  }
}

export async function acknowledgeDesignatedBuy(id: string): Promise<RunAction> {
  try {
    const message = await acknowledgeDesignated(id);
    revalidatePath("/trade");
    return { ok: true, message, orders: await listCurrentOrders() };
  } catch (error) {
    return { ok: false, message: failure(error, "보류를 해제하지 못했습니다."), orders: await listCurrentOrders().catch(() => []) };
  }
}
