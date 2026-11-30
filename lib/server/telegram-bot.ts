import { keyLast4 } from "@/lib/advice-model";
import { prisma } from "@/lib/db";
import { cleanTelegramToken } from "@/lib/telegram-token";
import { decryptSecret, encryptSecret } from "@/lib/server/secret-box";
import { hashTelegramToken } from "@/lib/server/telegram-hash";
import { dropTelegramRuntime, ensureTelegramPoller } from "@/lib/server/telegram";

export { hashTelegramToken };

/** 호출 직전에만 복호화한다. 없거나 깨졌으면 null. */
export async function readUserTelegramToken(userId: string): Promise<string | null> {
  const row = await prisma.user.findUnique({
    where: { id: userId },
    select: { telegramBotCipher: true },
  });
  if (!row?.telegramBotCipher) return null;
  try {
    return cleanTelegramToken(decryptSecret(row.telegramBotCipher));
  } catch {
    return null;
  }
}

/** 암호문만 저장한다. 토큰이 바뀌면 이 계정의 채팅 연결만 끊는다. 같은 봇은 다른 회원도 쓸 수 있다. */
export async function persistTelegramBot(userId: string, token: string): Promise<{ last4: string; relink: boolean }> {
  const clean = cleanTelegramToken(token);
  if (!clean) throw new Error("봇 토큰 형식이 아닙니다.");
  const hash = hashTelegramToken(clean);
  const previous = await readUserTelegramToken(userId);
  const same = previous === clean;
  if (!same) await dropTelegramRuntime(userId);
  await prisma.user.update({
    where: { id: userId },
    data: {
      telegramBotCipher: encryptSecret(clean),
      telegramBotLast4: keyLast4(clean),
      telegramBotHash: hash,
      ...(same ? {} : { telegramChatId: null, telegramLinkCode: null, telegramLinkExpires: null }),
    },
  });
  return { last4: keyLast4(clean), relink: !same };
}

/** 서버가 켜질 때, 연결 코드를 기다리다 끊긴 봇만 다시 본다. 봇마다 한 번이다. */
export async function resumeTelegramPollers(): Promise<void> {
  const rows = await prisma.user.findMany({
    where: { telegramLinkCode: { not: null }, telegramChatId: null, telegramBotCipher: { not: "" } },
    select: { id: true },
  });
  const seen = new Set<string>();
  for (const row of rows) {
    const token = await readUserTelegramToken(row.id);
    if (!token || seen.has(token)) continue;
    seen.add(token);
    ensureTelegramPoller(token);
  }
}

export async function clearTelegramBot(userId: string): Promise<void> {
  await dropTelegramRuntime(userId);
  await prisma.user.update({
    where: { id: userId },
    data: {
      telegramBotCipher: "",
      telegramBotLast4: "",
      telegramBotHash: null,
      telegramChatId: null,
      telegramLinkCode: null,
      telegramLinkExpires: null,
    },
  });
}
