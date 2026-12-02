import { afterEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { decryptSecret } from "@/lib/server/secret-box";
import { cleanKbSecret, deleteKbCredentials, saveKbCredentials } from "@/lib/server/kb-keys";

const EMAIL = "kb-key-test@example.com";

describe("KB증권 키 저장", () => {
  afterEach(async () => {
    await prisma.user.deleteMany({ where: { email: EMAIL } });
  });

  it("키 형식이 아니면 거절한다", () => {
    expect(cleanKbSecret("short")).toBeNull();
    expect(cleanKbSecret("has space-key")).toBeNull();
    expect(cleanKbSecret("KBappkeyexample")).toBe("KBappkeyexample");
  });

  it("평문 대신 암호문만 저장하고 다시 읽는다", async () => {
    process.env.ADVICE_KEY_SECRET = process.env.ADVICE_KEY_SECRET || "test-secret-for-kb";
    const user = await prisma.user.create({
      data: { email: EMAIL, passwordHash: "test", approved: true },
    });
    const appKey = "KBappkeyexample12";
    const appSecret = "appsecretvalue1234";
    const mask = await saveKbCredentials(user.id, appKey, appSecret);
    const row = await prisma.userKbCredential.findUniqueOrThrow({ where: { userId: user.id } });
    expect(row.appKeyCipher).not.toContain(appKey);
    expect(row.appSecretCipher).not.toContain(appSecret);
    expect(mask).toEqual({ appKeyLast4: appKey.slice(-4), appSecretLast4: appSecret.slice(-4) });
    expect(decryptSecret(row.appKeyCipher)).toBe(appKey);
    expect(decryptSecret(row.appSecretCipher)).toBe(appSecret);
    await deleteKbCredentials(user.id);
    expect(await prisma.userKbCredential.findUnique({ where: { userId: user.id } })).toBeNull();
  });
});
