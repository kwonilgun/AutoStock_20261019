"use client";

import { useState, useTransition } from "react";
import { deleteKbKeys, saveKbKeys } from "@/lib/server/broker-actions";
import type { KbKeyMask } from "@/lib/server/kb-keys";

const fieldClass =
  "h-12 w-full rounded-2xl bg-[#f2f4f6] px-4 text-[16px] font-semibold text-[#191f28] outline-none ring-[#3182f6] placeholder:font-medium placeholder:text-[#b0b8c1] focus:ring-2";

export function KbKeyForm({ saved }: { saved: KbKeyMask | null }) {
  const [mask, setMask] = useState(saved);
  const [appKey, setAppKey] = useState("");
  const [appSecret, setAppSecret] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();

  return (
    <section className="rounded-[22px] bg-white px-5 py-5">
      <p className="text-[13px] font-medium text-[#8b95a1]">KB증권</p>
      <h2 className="mt-1 text-[16px] font-bold text-[#191f28]">Open API 키</h2>
      <p className="mt-1.5 text-[13px] leading-5 text-[#6b7684]">
        이 계정의 자산 화면에만 쓰입니다. 신청한 실전 계좌의 국내·미국 주식 보유를 읽습니다. 주문은 보내지 않습니다. 서버에는 암호화해서 저장하고, 저장 뒤에는 끝 네 자리만 보여 줍니다. 호출할 때 이 서버의 IP와 MAC 주소를 함께 보냅니다.
      </p>
      {mask ? (
        <p className="mt-3 text-[13px] font-medium text-[#4e5968]">
          App Key ····{mask.appKeyLast4} · App Secret ····{mask.appSecretLast4}
        </p>
      ) : (
        <p className="mt-3 text-[13px] text-[#8b95a1]">아직 저장하지 않았습니다.</p>
      )}
      <form
        className="mt-4 flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setMessage(null);
          setFailed(false);
          start(async () => {
            if (mask && !appKey.trim() && !appSecret.trim()) {
              setFailed(false);
              setMessage("저장된 키입니다. 바꾸려면 칸을 눌러 새 값을 입력해 주세요.");
              return;
            }
            const result = await saveKbKeys(appKey, appSecret);
            setFailed(!result.ok);
            setMessage(result.message);
            if (!result.ok) return;
            setMask(result.saved);
            setAppKey("");
            setAppSecret("");
          });
        }}
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold text-[#4e5968]">App Key</span>
          <input
            name="appKey"
            autoComplete="off"
            spellCheck={false}
            value={appKey}
            onChange={(event) => setAppKey(event.target.value)}
            className={fieldClass}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold text-[#4e5968]">App Secret</span>
          <input
            name="appSecret"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            value={appSecret}
            onChange={(event) => setAppSecret(event.target.value)}
            className={fieldClass}
          />
        </label>
        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={pending}
            className="inline-flex h-11 items-center rounded-xl bg-[#3182f6] px-4 text-[15px] font-semibold text-white disabled:opacity-50"
          >
            저장
          </button>
          {mask ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setMessage(null);
                setFailed(false);
                start(async () => {
                  const result = await deleteKbKeys();
                  setFailed(!result.ok);
                  setMessage(result.message);
                  if (result.ok) setMask(null);
                });
              }}
              className="inline-flex h-11 items-center rounded-xl bg-[#f2f4f6] px-4 text-[15px] font-semibold text-[#f04452] disabled:opacity-50"
            >
              삭제
            </button>
          ) : null}
        </div>
      </form>
      {message ? <p className={`mt-3 text-[13px] font-medium ${failed ? "text-[#f04452]" : "text-[#3182f6]"}`}>{message}</p> : null}
    </section>
  );
}
