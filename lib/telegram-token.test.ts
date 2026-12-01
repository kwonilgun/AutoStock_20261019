import { describe, expect, it } from "vitest";
import { cleanTelegramToken, telegramBotId } from "./telegram-token";

describe("텔레그램 봇 토큰", () => {
  it("BotFather 형식만 받는다", () => {
    const token = "123456789:AAHexampleTokenValue_1234567890";
    expect(cleanTelegramToken(`  ${token}  `)).toBe(token);
    expect(cleanTelegramToken("not-a-token")).toBeNull();
    expect(cleanTelegramToken("12345:short")).toBeNull();
    expect(cleanTelegramToken("123456789:has space in token value")).toBeNull();
    expect(telegramBotId(`  ${token}  `)).toBe("123456789");
    expect(telegramBotId("not-a-token")).toBeNull();
  });
});
