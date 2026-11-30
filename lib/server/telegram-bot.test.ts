import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { decryptSecret } from "@/lib/server/secret-box";
import { TelegramBotTakenError, clearTelegramBot, persistTelegramBot } from "@/lib/server/telegram-bot";

const EMAIL = "telegram-bot-test@example.com";
const OTHER = "telegram-bot-other@example.com";
const TOKEN = "123456789:AAHexampleTokenValue_1234567890";
const NEXT = "987654321:BBHexampleTokenValue_0987654321";

describe("회원별 텔레그램 봇 토큰", () => {
  afterEach(async () => {
    await prisma.user.deleteMany({ where: { email: { in: [EMAIL, OTHER] } } });
  });

  it("평문 대신 암호문만 저장하고, 토큰이 바뀌면 채팅 연결을 끊는다", async () => {
    process.env.ADVICE_KEY_SECRET = process.env.ADVICE_KEY_SECRET || "test-secret-for-telegram";
    const user = await prisma.user.create({
      data: { email: EMAIL, passwordHash: "test", approved: true, telegramChatId: "100" },
    });
    const saved = await persistTelegramBot(user.id, TOKEN);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(saved).toEqual({ last4: TOKEN.slice(-4), relink: true });
    expect(row.telegramBotCipher).not.toContain(TOKEN);
    expect(row.telegramChatId).toBeNull();
    expect(decryptSecret(row.telegramBotCipher)).toBe(TOKEN);

    await prisma.user.update({ where: { id: user.id }, data: { telegramChatId: "100" } });
    const again = await persistTelegramBot(user.id, TOKEN);
    const kept = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(again.relink).toBe(false);
    expect(kept.telegramChatId).toBe("100");

    await persistTelegramBot(user.id, NEXT);
    const changed = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(changed.telegramChatId).toBeNull();
    expect(decryptSecret(changed.telegramBotCipher)).toBe(NEXT);

    await clearTelegramBot(user.id);
    const cleared = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(cleared.telegramBotCipher).toBe("");
    expect(cleared.telegramBotHash).toBeNull();
  });

  it("같은 봇 토큰을 다른 계정에 다시 저장하지 않는다", async () => {
    process.env.ADVICE_KEY_SECRET = process.env.ADVICE_KEY_SECRET || "test-secret-for-telegram";
    const first = await prisma.user.create({ data: { email: EMAIL, passwordHash: "test", approved: true } });
    const second = await prisma.user.create({ data: { email: OTHER, passwordHash: "test", approved: true } });
    await persistTelegramBot(first.id, TOKEN);
    await expect(persistTelegramBot(second.id, TOKEN)).rejects.toBeInstanceOf(TelegramBotTakenError);
  });
});
