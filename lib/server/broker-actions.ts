"use server";

import { revalidatePath } from "next/cache";
import { SecretBoxError } from "@/lib/server/secret-box";
import { getCurrentUser } from "@/lib/server/session";
import { loadBrokerHoldings } from "@/lib/server/broker-holdings";
import { forgetKbSession } from "@/lib/server/kb";
import { cleanKbSecret, deleteKbCredentials, saveKbCredentials, type KbKeyMask } from "@/lib/server/kb-keys";
import { forgetKisSession } from "@/lib/server/kis";
import { cleanKisSecret, deleteKisCredentials, saveKisCredentials, splitKisAccount, type KisKeyMask } from "@/lib/server/kis-keys";
import type { TossHolding } from "@/lib/toss/parse";

export type KisKeyActionResult = {
  ok: boolean;
  message: string;
  saved: KisKeyMask | null;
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

export async function saveKisKeys(appKey: string, appSecret: string, account: string, product: string): Promise<KisKeyActionResult> {
  const userId = await memberId();
  if (!userId) return { ok: false, message: "로그인 후 저장할 수 있습니다.", saved: null };
  const key = cleanKisSecret(appKey);
  const secret = cleanKisSecret(appSecret);
  const accountParts = splitKisAccount(account, product);
  if (!key || !secret || !accountParts) {
    return { ok: false, message: "App Key, App Secret, 계좌번호 8자리를 확인해 주세요. 상품코드는 두 자리입니다.", saved: null };
  }
  try {
    const saved = await saveKisCredentials(userId, key, secret, accountParts.accountNo, accountParts.productCode);
    forgetKisSession(userId);
    refresh();
    return { ok: true, message: "저장했습니다. 끝 네 자리만 표시합니다.", saved };
  } catch (error) {
    if (error instanceof SecretBoxError) {
      return { ok: false, message: "서버에 키 암호화 설정이 없습니다.", saved: null };
    }
    return { ok: false, message: "키를 저장하지 못했습니다.", saved: null };
  }
}

export type KbKeyActionResult = {
  ok: boolean;
  message: string;
  saved: KbKeyMask | null;
};

export async function saveKbKeys(appKey: string, appSecret: string): Promise<KbKeyActionResult> {
  const userId = await memberId();
  if (!userId) return { ok: false, message: "로그인 후 저장할 수 있습니다.", saved: null };
  const key = cleanKbSecret(appKey);
  const secret = cleanKbSecret(appSecret);
  if (!key || !secret) {
    return { ok: false, message: "App Key와 App Secret을 확인해 주세요.", saved: null };
  }
  try {
    const saved = await saveKbCredentials(userId, key, secret);
    forgetKbSession(userId);
    refresh();
    return { ok: true, message: "저장했습니다. 끝 네 자리만 표시합니다.", saved };
  } catch (error) {
    if (error instanceof SecretBoxError) {
      return { ok: false, message: "서버에 키 암호화 설정이 없습니다.", saved: null };
    }
    return { ok: false, message: "키를 저장하지 못했습니다.", saved: null };
  }
}

export async function deleteKbKeys(): Promise<KbKeyActionResult> {
  const userId = await memberId();
  if (!userId) return { ok: false, message: "로그인 후 삭제할 수 있습니다.", saved: null };
  await deleteKbCredentials(userId);
  forgetKbSession(userId);
  refresh();
  return { ok: true, message: "KB증권 키를 삭제했습니다.", saved: null };
}

export async function deleteKisKeys(): Promise<KisKeyActionResult> {
  const userId = await memberId();
  if (!userId) return { ok: false, message: "로그인 후 삭제할 수 있습니다.", saved: null };
  await deleteKisCredentials(userId);
  forgetKisSession(userId);
  refresh();
  return { ok: true, message: "한국투자증권 키를 삭제했습니다.", saved: null };
}

export type BrokerImportFetch =
  | { status: "ready"; items: TossHolding[]; notices: string[] }
  | { status: "unconfigured" }
  | { status: "empty"; notices: string[] }
  | { status: "unavailable"; message: string };

/** 자동 버튼을 눌렀을 때만 보유를 읽는다. 키와 계좌번호는 반환하지 않는다. */
export async function loadBrokerHoldingsForImport(): Promise<BrokerImportFetch> {
  const result = await loadBrokerHoldings();
  if (result.status === "ready") {
    return result.items.length === 0
      ? { status: "empty", notices: result.notices }
      : { status: "ready", items: result.items, notices: result.notices };
  }
  if (result.status === "unconfigured") return { status: "unconfigured" };
  if (result.status === "hidden") {
    return { status: "unavailable", message: "증권사에서 가져올 수 없습니다. 직접 입력해 주세요." };
  }
  return { status: "unavailable", message: result.message };
}
