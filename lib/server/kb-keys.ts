import { keyLast4 } from "@/lib/advice-model";
import { prisma } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/server/secret-box";

export type KbKeyMask = {
  appKeyLast4: string;
  appSecretLast4: string;
};

const SECRET_MIN = 8;
const SECRET_MAX = 300;

/** 공백 없는 App Key·App Secret. 길이가 벗어나면 null. */
export function cleanKbSecret(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length < SECRET_MIN || trimmed.length > SECRET_MAX) return null;
  if (/\s/.test(trimmed)) return null;
  return trimmed;
}

export async function readKbKeyMask(userId: string): Promise<KbKeyMask | null> {
  const row = await prisma.userKbCredential.findUnique({
    where: { userId },
    select: { appKeyLast4: true, appSecretLast4: true },
  });
  if (!row) return null;
  return row;
}

/** 호출 직전에만 복호화한다. 행이 없으면 null, 암호문이 깨지면 corrupt. */
export async function readKbCredentials(userId: string): Promise<{ appKey: string; appSecret: string } | null | "corrupt"> {
  const row = await prisma.userKbCredential.findUnique({
    where: { userId },
    select: { appKeyCipher: true, appSecretCipher: true },
  });
  if (!row) return null;
  try {
    return {
      appKey: decryptSecret(row.appKeyCipher),
      appSecret: decryptSecret(row.appSecretCipher),
    };
  } catch {
    return "corrupt";
  }
}

export async function saveKbCredentials(userId: string, appKey: string, appSecret: string): Promise<KbKeyMask> {
  const mask = { appKeyLast4: keyLast4(appKey), appSecretLast4: keyLast4(appSecret) };
  const data = {
    appKeyCipher: encryptSecret(appKey),
    appSecretCipher: encryptSecret(appSecret),
    ...mask,
  };
  await prisma.userKbCredential.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  });
  return mask;
}

export async function deleteKbCredentials(userId: string): Promise<void> {
  await prisma.userKbCredential.deleteMany({ where: { userId } });
}
