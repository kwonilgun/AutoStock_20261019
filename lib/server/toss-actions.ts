"use server";

import { revalidatePath } from "next/cache";
import { isIncomeFetchRange } from "@/lib/engine/income-period";
import { seoulDay } from "@/lib/format";
import { SecretBoxError } from "@/lib/server/secret-box";
import { getCurrentUser } from "@/lib/server/session";
import { forgetTossSession, loadTossHoldings, loadTossIncomes } from "@/lib/server/toss";
import { cleanTossKey, deleteTossCredentials, saveTossCredentials, type TossKeyMask } from "@/lib/server/toss-keys";
import type { TossCashIncome, TossIncomeRange } from "@/lib/toss/income";
import type { TossHolding } from "@/lib/toss/parse";

export type TossKeyActionResult = {
  ok: boolean;
  message: string;
  saved: TossKeyMask | null;
};

function refresh() {
  revalidatePath("/settings");
  revalidatePath("/portfolio");
}

async function memberId(): Promise<string | null> {
  const user = await getCurrentUser();
  if (!user || user.role !== "user") return null;
  return user.id;
}

export async function saveTossKeys(clientId: string, clientSecret: string): Promise<TossKeyActionResult> {
  const userId = await memberId();
  if (!userId) return { ok: false, message: "로그인 후 저장할 수 있습니다.", saved: null };
  const id = cleanTossKey(clientId);
  const secret = cleanTossKey(clientSecret);
  if (!id || !secret) {
    return { ok: false, message: "Client ID와 Client Secret을 공백 없이 8자 이상 입력해 주세요.", saved: null };
  }
  try {
    const saved = await saveTossCredentials(userId, id, secret);
    forgetTossSession(userId);
    refresh();
    return { ok: true, message: "저장했습니다. 끝 네 자리만 표시합니다.", saved };
  } catch (error) {
    if (error instanceof SecretBoxError) {
      return { ok: false, message: "서버에 키 암호화 설정이 없습니다.", saved: null };
    }
    return { ok: false, message: "키를 저장하지 못했습니다.", saved: null };
  }
}

export type TossImportFetch =
  | { status: "ready"; items: TossHolding[] }
  | { status: "unconfigured" }
  | { status: "empty" }
  | { status: "unavailable"; message: string };

/** 자동 버튼을 눌렀을 때만 토스 보유를 읽는다. 키와 계좌번호는 반환하지 않는다. */
export async function loadTossHoldingsForImport(): Promise<TossImportFetch> {
  const result = await loadTossHoldings();
  if (result.status === "ready") {
    return result.items.length === 0 ? { status: "empty" } : { status: "ready", items: result.items };
  }
  if (result.status === "unconfigured") return { status: "unconfigured" };
  if (result.status === "hidden") {
    return { status: "unavailable", message: "토스에서 가져올 수 없습니다. 직접 입력해 주세요." };
  }
  return { status: "unavailable", message: result.message };
}

export type TossIncomeFetch =
  | { status: "ready"; items: TossCashIncome[]; truncated: boolean }
  | { status: "unconfigured" }
  | { status: "empty" }
  | { status: "unavailable"; message: string };

/** 수익 자동 버튼을 눌렀을 때만, 화면에 고른 기간의 토스 배당과 이자를 읽는다. 키와 계좌번호는 반환하지 않는다. */
export async function loadTossIncomesForImport(range: TossIncomeRange): Promise<TossIncomeFetch> {
  if (!isIncomeFetchRange(range, seoulDay())) {
    return { status: "unavailable", message: "가져올 기간을 다시 선택해 주세요." };
  }
  const result = await loadTossIncomes(range);
  if (result.status === "ready") {
    return result.items.length === 0 ? { status: "empty" } : { status: "ready", items: result.items, truncated: result.truncated };
  }
  if (result.status === "unconfigured") return { status: "unconfigured" };
  if (result.status === "hidden") {
    return { status: "unavailable", message: "토스에서 가져올 수 없습니다. 직접 입력해 주세요." };
  }
  return { status: "unavailable", message: result.message };
}

export async function deleteTossKeys(): Promise<TossKeyActionResult> {
  const userId = await memberId();
  if (!userId) return { ok: false, message: "로그인 후 삭제할 수 있습니다.", saved: null };
  await deleteTossCredentials(userId);
  forgetTossSession(userId);
  refresh();
  return { ok: true, message: "토스 키를 삭제했습니다.", saved: null };
}
