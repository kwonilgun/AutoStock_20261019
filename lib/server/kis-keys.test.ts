import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { decryptSecret } from "@/lib/server/secret-box";
import { cleanKisSecret, deleteKisCredentials, saveKisCredentials, splitKisAccount } from "@/lib/server/kis-keys";

const EMAIL = "kis-key-test@example.com";

describe("한국투자증권 키 저장", () => {
  afterEach(async () => {
    await prisma.user.deleteMany({ where: { email: EMAIL } });
  });

  it("키와 계좌 형식이 아니면 거절한다", () => {
    expect(cleanKisSecret("short")).toBeNull();
    expect(cleanKisSecret("has space-key")).toBeNull();
    expect(cleanKisSecret("PSappkeyexample")).toBe("PSappkeyexample");
    expect(splitKisAccount("12345678", "")).toEqual({ accountNo: "12345678", productCode: "01" });
    expect(splitKisAccount("12345678-22", "01")).toEqual({ accountNo: "12345678", productCode: "22" });
    expect(splitKisAccount("1234567", "01")).toBeNull();
    expect(splitKisAccount("12345678", "1")).toBeNull();
  });

  it("평문 대신 암호문만 저장하고 다시 읽는다", async () => {
    process.env.ADVICE_KEY_SECRET = process.env.ADVICE_KEY_SECRET || "test-secret-for-kis";
    const user = await prisma.user.create({
      data: { email: EMAIL, passwordHash: "test", approved: true },
    });
    const appKey = "PSappkeyexample12";
    const appSecret = "appsecretvalue1234";
    const mask = await saveKisCredentials(user.id, appKey, appSecret, "12345678", "01");
    const row = await prisma.userKisCredential.findUniqueOrThrow({ where: { userId: user.id } });
    expect(row.appKeyCipher).not.toContain(appKey);
    expect(row.appSecretCipher).not.toContain(appSecret);
    expect(row.accountCipher).not.toBe("12345678");
    expect(row.productCipher).not.toBe("01");
    expect(mask).toEqual({
      appKeyLast4: appKey.slice(-4),
      appSecretLast4: appSecret.slice(-4),
      accountLast4: "5678",
      productCode: "01",
    });
    expect(decryptSecret(row.appKeyCipher)).toBe(appKey);
    expect(decryptSecret(row.appSecretCipher)).toBe(appSecret);
    expect(decryptSecret(row.accountCipher)).toBe("12345678");
    expect(decryptSecret(row.productCipher)).toBe("01");
    await deleteKisCredentials(user.id);
    expect(await prisma.userKisCredential.findUnique({ where: { userId: user.id } })).toBeNull();
  });
});
