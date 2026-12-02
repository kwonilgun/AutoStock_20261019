import { keyLast4 } from "@/lib/advice-model";
import { prisma } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/server/secret-box";

export type KisKeyMask = {
  appKeyLast4: string;
  appSecretLast4: string;
  accountLast4: string;
  productCode: string;
};

const SECRET_MIN = 8;
const SECRET_MAX = 300;

/** 공백 없는 App Key·App Secret. 길이가 벗어나면 null. */
export function cleanKisSecret(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length < SECRET_MIN || trimmed.length > SECRET_MAX) return null;
  if (/\s/.test(trimmed)) return null;
  return trimmed;
}

/** 계좌 8자리와 상품코드 2자리. 12345678-01 형태면 상품코드 칸보다 앞선다. 상품코드가 비면 01. */
export function splitKisAccount(account: string, product: string): { accountNo: string; productCode: string } | null {
  const dashed = account.trim().match(/^(\d{8})-(\d{2})$/);
  if (dashed) return { accountNo: dashed[1], productCode: dashed[2] };
  if (!/^\d{8}$/.test(account.trim())) return null;
  const productCode = product.trim() || "01";
  if (!/^\d{2}$/.test(productCode)) return null;
  return { accountNo: account.trim(), productCode };
}

export async function readKisKeyMask(userId: string): Promise<KisKeyMask | null> {
  const row = await prisma.userKisCredential.findUnique({
    where: { userId },
    select: { appKeyLast4: true, appSecretLast4: true, accountLast4: true, productCode: true },
  });
  if (!row) return null;
  return row;
}

/** 호출 직전에만 복호화한다. 행이 없으면 null, 암호문이 깨지면 corrupt. */
export async function readKisCredentials(
  userId: string,
): Promise<{ appKey: string; appSecret: string; accountNo: string; productCode: string } | null | "corrupt"> {
  const row = await prisma.userKisCredential.findUnique({
    where: { userId },
    select: { appKeyCipher: true, appSecretCipher: true, accountCipher: true, productCipher: true },
  });
  if (!row) return null;
  try {
    return {
      appKey: decryptSecret(row.appKeyCipher),
      appSecret: decryptSecret(row.appSecretCipher),
      accountNo: decryptSecret(row.accountCipher),
      productCode: decryptSecret(row.productCipher),
    };
  } catch {
    return "corrupt";
  }
}

export async function saveKisCredentials(
  userId: string,
  appKey: string,
  appSecret: string,
  accountNo: string,
  productCode: string,
): Promise<KisKeyMask> {
  const mask = {
    appKeyLast4: keyLast4(appKey),
    appSecretLast4: keyLast4(appSecret),
    accountLast4: keyLast4(accountNo),
    productCode,
  };
  const data = {
    appKeyCipher: encryptSecret(appKey),
    appSecretCipher: encryptSecret(appSecret),
    accountCipher: encryptSecret(accountNo),
    productCipher: encryptSecret(productCode),
    ...mask,
  };
  await prisma.userKisCredential.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  });
  return mask;
}

export async function deleteKisCredentials(userId: string): Promise<void> {
  await prisma.userKisCredential.deleteMany({ where: { userId } });
}
