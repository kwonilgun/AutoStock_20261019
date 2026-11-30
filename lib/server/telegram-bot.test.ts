import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { decryptSecret } from "@/lib/server/secret-box";
import { clearTelegramBot, persistTelegramBot } from "@/lib/server/telegram-bot";
import { TELEGRAM_LINK_MS, matchTelegramStart } from "@/lib/server/telegram";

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

  it("같은 봇 토큰을 다른 계정도 저장하고, 한쪽을 지워도 다른 쪽은 남는다", async () => {
    process.env.ADVICE_KEY_SECRET = process.env.ADVICE_KEY_SECRET || "test-secret-for-telegram";
    const first = await prisma.user.create({ data: { email: EMAIL, passwordHash: "test", approved: true } });
    const second = await prisma.user.create({ data: { email: OTHER, passwordHash: "test", approved: true, telegramChatId: "200" } });
    await persistTelegramBot(first.id, TOKEN);
    await prisma.user.update({ where: { id: first.id }, data: { telegramChatId: "100" } });
    const saved = await persistTelegramBot(second.id, TOKEN);
    const shared = await prisma.user.findUniqueOrThrow({ where: { id: first.id } });
    const joined = await prisma.user.findUniqueOrThrow({ where: { id: second.id } });
    expect(saved.relink).toBe(true);
    expect(shared.telegramChatId).toBe("100");
    expect(shared.telegramBotHash).toBe(joined.telegramBotHash);
    expect(joined.telegramChatId).toBeNull();
    expect(decryptSecret(joined.telegramBotCipher)).toBe(TOKEN);

    await clearTelegramBot(second.id);
    const kept = await prisma.user.findUniqueOrThrow({ where: { id: first.id } });
    const cleared = await prisma.user.findUniqueOrThrow({ where: { id: second.id } });
    expect(decryptSecret(kept.telegramBotCipher)).toBe(TOKEN);
    expect(kept.telegramChatId).toBe("100");
    expect(cleared.telegramBotHash).toBeNull();
    expect(cleared.telegramChatId).toBeNull();
  });
});

describe("같은 봇의 시작 코드", () => {
  const expires = new Date(Date.now() + 60 * 60 * 1000);
  const fresh = Math.floor((expires.getTime() - TELEGRAM_LINK_MS) / 1000) + 30;

  it("코드가 가리키는 회원만 연결한다", () => {
    const rows = [
      { id: "a", telegramChatId: null, telegramLinkCode: "CODEAAAA", telegramLinkExpires: expires },
      { id: "b", telegramChatId: null, telegramLinkCode: "CODEBBBB", telegramLinkExpires: expires },
    ];
    expect(matchTelegramStart(rows, { chatId: "20", text: "/start CODEBBBB", date: fresh })).toEqual({
      kind: "link",
      userId: "b",
    });
    expect(matchTelegramStart(rows, { chatId: "20", text: "/start", date: fresh })).toEqual({ kind: "unlinked" });
    expect(matchTelegramStart(rows, { chatId: "20", text: "/start NOPECODE", date: fresh })).toEqual({ kind: "unlinked" });
  });

  it("이미 연결된 채팅의 예전 시작은 다시 답하지 않는다", () => {
    const rows = [{ id: "a", telegramChatId: "10", telegramLinkCode: null, telegramLinkExpires: null }];
    const old = Math.floor((expires.getTime() - TELEGRAM_LINK_MS) / 1000) - 60;
    expect(matchTelegramStart(rows, { chatId: "10", text: "/start CODEAAAA", date: fresh })).toEqual({ kind: "ignore" });
    expect(matchTelegramStart(rows, { chatId: "10", text: "/start", date: fresh })).toEqual({ kind: "ignore" });
    expect(
      matchTelegramStart(
        [{ id: "b", telegramChatId: null, telegramLinkCode: "CODEBBBB", telegramLinkExpires: expires }],
        { chatId: "20", text: "/start CODEBBBB", date: old },
      ),
    ).toEqual({ kind: "ignore" });
  });
});
