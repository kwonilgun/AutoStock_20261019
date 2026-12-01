import { Prisma } from "@prisma/client";
import { keyLast4 } from "@/lib/advice-model";
import { prisma } from "@/lib/db";
import { cleanTelegramToken, telegramBotId } from "@/lib/telegram-token";
import { decryptSecret, encryptSecret } from "@/lib/server/secret-box";
import { hashTelegramToken } from "@/lib/server/telegram-hash";
import { dropTelegramRuntime, ensureTelegramPoller } from "@/lib/server/telegram";

export { hashTelegramToken };

export const TELEGRAM_BOT_TAKEN =
  "이 봇은 다른 회원이 이미 쓰고 있습니다. BotFather에서 본인 봇을 새로 만들어 그 토큰을 넣어 주세요.";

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

async function assertTelegramBotFree(userId: string, botId: string): Promise<void> {
  const taken = await prisma.user.findFirst({
    where: { telegramBotId: botId, NOT: { id: userId } },
    select: { id: true },
  });
  if (taken) throw new Error(TELEGRAM_BOT_TAKEN);
}

/** 암호문만 저장한다. 봇 아이디는 회원마다 하나다. 토큰이 바뀌면 이 계정의 채팅 연결만 끊는다. */
export async function persistTelegramBot(
  userId: string,
  token: string,
): Promise<{ last4: string; botId: string; relink: boolean }> {
  const clean = cleanTelegramToken(token);
  const botId = clean ? telegramBotId(clean) : null;
  if (!clean || !botId) throw new Error("봇 토큰 형식이 아닙니다.");
  await assertTelegramBotFree(userId, botId);
  const hash = hashTelegramToken(clean);
  const previous = await readUserTelegramToken(userId);
  const same = previous === clean;
  if (!same) await dropTelegramRuntime(userId);
  try {
    await prisma.user.update({
      where: { id: userId },
      data: {
        telegramBotCipher: encryptSecret(clean),
        telegramBotLast4: keyLast4(clean),
        telegramBotId: botId,
        telegramBotHash: hash,
        ...(same ? {} : { telegramChatId: null, telegramLinkCode: null, telegramLinkExpires: null }),
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new Error(TELEGRAM_BOT_TAKEN);
    }
    throw error;
  }
  return { last4: keyLast4(clean), botId, relink: !same };
}

/**
 * 이미 같은 봇을 나눠 쓰던 계정은 먼저 만든 회원만 남긴다.
 * 나중에 같은 토큰을 넣은 계정은 토큰과 연결을 비워, 본인 봇을 새로 넣게 한다.
 */
export async function separateSharedTelegramBots(): Promise<void> {
  const rows = await prisma.user.findMany({
    where: { telegramBotCipher: { not: "" } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, email: true, telegramBotCipher: true, telegramBotId: true },
  });
  const ownerByBot = new Map<string, string>();
  for (const row of rows) {
    let botId = row.telegramBotId;
    if (!botId) {
      try {
        const token = cleanTelegramToken(decryptSecret(row.telegramBotCipher));
        botId = token ? telegramBotId(token) : null;
      } catch {
        botId = null;
      }
    }
    if (!botId) continue;
    const owner = ownerByBot.get(botId);
    if (owner && owner !== row.id) {
      await clearTelegramBot(row.id);
      console.log(`[telegram] cleared shared bot ${botId} for ${row.email}`);
      continue;
    }
    ownerByBot.set(botId, row.id);
    if (row.telegramBotId !== botId) {
      await prisma.user.update({ where: { id: row.id }, data: { telegramBotId: botId } });
    }
  }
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
      telegramBotId: null,
      telegramBotHash: null,
      telegramChatId: null,
      telegramLinkCode: null,
      telegramLinkExpires: null,
    },
  });
}
