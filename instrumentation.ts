export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { bootNode } = await import("@/lib/server/boot-node");
    await bootNode();
  }
}
