"use client";

import { useEffect, useState, useTransition } from "react";
import { ALERT_WINDOW_MINUTES } from "@/lib/engine/gap-alert";
import {
  confirmTelegramLink,
  deleteTelegramBotToken,
  refreshTelegramLink,
  saveTelegramAlertTimes,
  saveTelegramBotToken,
  saveTelegramGapBand,
  sendTelegramGapNow,
  startTelegramLink,
  unlinkTelegram,
} from "@/lib/server/telegram-actions";

const inputClass =
  "h-10 w-20 rounded-xl bg-[#f2f4f6] px-3 text-right text-[16px] font-bold text-[#191f28] outline-none ring-[#3182f6] [appearance:textfield] focus:ring-2 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

const timeClass =
  "h-10 rounded-xl bg-[#f2f4f6] px-3 text-[16px] font-bold text-[#191f28] outline-none ring-[#3182f6] focus:ring-2";

const tokenClass =
  "h-12 w-full rounded-2xl bg-[#f2f4f6] px-4 text-[16px] font-semibold text-[#191f28] outline-none ring-[#3182f6] placeholder:font-medium placeholder:text-[#b0b8c1] focus:ring-2";

export function TelegramAlert({
  linked,
  botReady,
  botLast4,
  botId,
  over,
  under,
  morning,
  afternoon,
}: {
  linked: boolean;
  botReady: boolean;
  botLast4: string;
  botId: string;
  over: number;
  under: number;
  morning: string;
  afternoon: string;
}) {
  const [connected, setConnected] = useState(linked);
  const [ready, setReady] = useState(botReady);
  const [last4, setLast4] = useState(botLast4);
  const [ownedBotId, setOwnedBotId] = useState(botId);
  const [tokenText, setTokenText] = useState("");
  const [tokenEditing, setTokenEditing] = useState(false);
  const [tokenMessage, setTokenMessage] = useState<string | null>(null);
  const [tokenFailed, setTokenFailed] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [overText, setOverText] = useState(String(over));
  const [underText, setUnderText] = useState(String(under));
  const [morningText, setMorningText] = useState(morning);
  const [afternoonText, setAfternoonText] = useState(afternoon);
  const [timeMessage, setTimeMessage] = useState<string | null>(null);
  const [timeFailed, setTimeFailed] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const tokenMask = ready && last4 && tokenText.length === 0 && !tokenEditing ? `····${last4}` : "";

  useEffect(() => {
    if (!url || connected) return;
    let stop = false;
    const tick = async () => {
      const linkedNow = await refreshTelegramLink();
      if (stop || !linkedNow) return;
      setConnected(true);
      setUrl(null);
      setMessage(`연결했습니다. 평일에 설정한 시각이 되면 바로 보내고, ${ALERT_WINDOW_MINUTES}분 안에 범위를 벗어난 괴리만 옵니다.`);
    };
    const id = window.setInterval(() => void tick(), 3000);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [url, connected]);

  return (
    <section className="rounded-[22px] bg-white px-5 py-5">
      <p className="text-[13px] font-medium text-[#8b95a1]">괴리 알림</p>
      <p className="mt-1 text-[16px] font-bold text-[#191f28]">텔레그램</p>
      <p className="mt-1.5 text-[13px] leading-5 text-[#6b7684]">
        평일에 아래 오전·오후 시각이 되면 바로, 그로부터 {ALERT_WINDOW_MINUTES}분 안에 주식, 채권, 자산, 현금 중 범위를 벗어난
        묶음만 이 계정으로 보냅니다. 주말과 공휴일에는 쉬고, 벗어난 묶음이 없으면 메시지를 보내지 않습니다. 지금 보내기도 같은
        범위만 바로 보냅니다.
      </p>
      <form
        className="mt-4 flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setTokenMessage(null);
          setTokenFailed(false);
          start(async () => {
            if (ready && !tokenText.trim()) {
              setTokenMessage("저장된 토큰입니다. 바꾸려면 칸을 눌러 새 토큰을 입력해 주세요.");
              return;
            }
            const result = await saveTelegramBotToken(tokenText);
            setTokenFailed(!result.ok);
            setTokenMessage(result.message);
            if (!result.ok) return;
            setReady(true);
            setLast4(result.last4);
            setOwnedBotId(result.botId);
            setTokenText("");
            setTokenEditing(false);
            setConnected(result.linked);
            if (!result.linked) setUrl(null);
          });
        }}
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-semibold text-[#4e5968]">봇 토큰</span>
          <input
            name="botToken"
            type={tokenMask ? "text" : "password"}
            autoComplete="off"
            spellCheck={false}
            readOnly={Boolean(tokenMask)}
            value={tokenMask || tokenText}
            placeholder="123456789:AAH..."
            onFocus={() => setTokenEditing(true)}
            onBlur={() => setTokenEditing(false)}
            onChange={(event) => setTokenText(event.target.value)}
            className={tokenClass}
            aria-label="봇 토큰"
          />
        </label>
        <p className="text-[13px] leading-5 text-[#6b7684]">
          BotFather에서 이 계정만 쓰는 봇을 만든 뒤 그 토큰을 넣습니다. 다른 회원이 이미 쓰는 봇 아이디는 저장되지 않습니다. 토큰은
          암호화해서 두며, 저장 뒤에는 봇 아이디와 끝 네 자리만 보여 줍니다.
        </p>
        {ready && ownedBotId ? (
          <p className="text-[13px] font-medium text-[#4e5968]">이 계정의 봇 아이디 {ownedBotId}</p>
        ) : null}
        <div className="flex items-center gap-2">
          <button
            type="submit"
            disabled={pending}
            className="inline-flex h-11 items-center rounded-xl bg-[#3182f6] px-4 text-[15px] font-semibold text-white disabled:opacity-50"
          >
            토큰 저장
          </button>
          {ready ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setTokenMessage(null);
                setTokenFailed(false);
                start(async () => {
                  const result = await deleteTelegramBotToken();
                  setTokenFailed(!result.ok);
                  setTokenMessage(result.message);
                  if (!result.ok) return;
                  setReady(false);
                  setLast4("");
                  setOwnedBotId("");
                  setTokenText("");
                  setConnected(false);
                  setUrl(null);
                });
              }}
              className="inline-flex h-11 items-center rounded-xl bg-[#f2f4f6] px-4 text-[15px] font-semibold text-[#f04452] disabled:opacity-50"
            >
              토큰 삭제
            </button>
          ) : null}
        </div>
        {tokenMessage ? (
          <p className={`text-[13px] font-medium ${tokenFailed ? "text-[#f04452]" : "text-[#3182f6]"}`}>{tokenMessage}</p>
        ) : null}
      </form>
      <div className="mt-4 flex flex-col gap-2">
        <label className="flex items-center justify-between gap-3">
          <span className="text-[14px] font-semibold text-[#191f28]">오전</span>
          <input
            type="time"
            step={60}
            value={morningText}
            onChange={(event) => setMorningText(event.target.value)}
            className={timeClass}
            aria-label="오전 알림 시각"
          />
        </label>
        <label className="flex items-center justify-between gap-3">
          <span className="text-[14px] font-semibold text-[#191f28]">오후</span>
          <input
            type="time"
            step={60}
            value={afternoonText}
            onChange={(event) => setAfternoonText(event.target.value)}
            className={timeClass}
            aria-label="오후 알림 시각"
          />
        </label>
        <p className="text-[13px] leading-5 text-[#6b7684]">
          시각이 되면 바로 한 번 보냅니다. 노트북이 잠들어 있으면 {ALERT_WINDOW_MINUTES}분 안에 깨어날 때 그 회차를 보냅니다.
          0:00부터 23:30까지 고를 수 있고, 오후는 오전보다 {ALERT_WINDOW_MINUTES}분 뒤여야 합니다.
        </p>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setTimeMessage(null);
            setTimeFailed(false);
            start(async () => {
              const result = await saveTelegramAlertTimes(morningText, afternoonText);
              setTimeFailed(!result.ok);
              setTimeMessage(result.message);
              if (!result.ok) return;
              setMorningText(result.morning);
              setAfternoonText(result.afternoon);
            });
          }}
          className="inline-flex h-11 items-center self-start rounded-xl bg-[#f2f4f6] px-4 text-[15px] font-semibold text-[#191f28] disabled:opacity-50"
        >
          시간 저장
        </button>
        {timeMessage ? (
          <p className={`text-[13px] font-medium ${timeFailed ? "text-[#f04452]" : "text-[#3182f6]"}`}>{timeMessage}</p>
        ) : null}
      </div>
      <div className="mt-4 flex flex-col gap-2">
        <label className="flex items-center justify-between gap-3">
          <span className="text-[14px] font-semibold text-[#191f28]">플러스</span>
          <span className="flex items-center gap-2">
            <input
              inputMode="decimal"
              value={overText}
              onChange={(event) => setOverText(event.target.value)}
              className={inputClass}
              aria-label="플러스 괴리"
            />
            <span className="w-12 text-[13px] font-medium text-[#6b7684]">%p 이상</span>
          </span>
        </label>
        <label className="flex items-center justify-between gap-3">
          <span className="text-[14px] font-semibold text-[#191f28]">마이너스</span>
          <span className="flex items-center gap-2">
            <input
              inputMode="decimal"
              value={underText}
              onChange={(event) => setUnderText(event.target.value)}
              className={inputClass}
              aria-label="마이너스 괴리"
            />
            <span className="w-12 text-[13px] font-medium text-[#6b7684]">%p 이하</span>
          </span>
        </label>
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setMessage(null);
            start(async () => {
              const result = await saveTelegramGapBand(overText, underText);
              setMessage(result.message);
              if (result.ok) {
                setOverText(String(result.over));
                setUnderText(String(result.under));
              }
            });
          }}
          className="mt-1 inline-flex h-11 items-center self-start rounded-xl bg-[#f2f4f6] px-4 text-[15px] font-semibold text-[#191f28] disabled:opacity-50"
        >
          범위 저장
        </button>
      </div>
      {message ? <p className="mt-2 text-[13px] font-medium text-[#3182f6]">{message}</p> : null}
      <div className="mt-3 flex flex-col items-start gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setMessage(null);
            start(async () => {
              const result = await sendTelegramGapNow(overText, underText);
              setMessage(result.message);
              if (result.over !== undefined && result.under !== undefined) {
                setOverText(String(result.over));
                setUnderText(String(result.under));
              }
            });
          }}
          className="inline-flex h-11 items-center rounded-xl bg-[#3182f6] px-4 text-[15px] font-semibold text-white disabled:opacity-50"
        >
          지금 보내기
        </button>
        {!ready ? (
          <p className="text-[13px] leading-5 text-[#6b7684]">봇 토큰을 저장하면 이 계정으로 연결할 수 있습니다.</p>
        ) : null}
        {connected ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setMessage(null);
              start(async () => {
                const result = await unlinkTelegram();
                setMessage(result.message);
                if (result.ok) {
                  setConnected(false);
                  setUrl(null);
                }
              });
            }}
            className="text-[14px] font-semibold text-[#8b95a1] disabled:opacity-50"
          >
            연결 해제
          </button>
        ) : null}
      </div>
      {ready && !connected ? (
        <div className="mt-3 flex flex-col items-start gap-2">
          {url ? (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-11 items-center rounded-xl bg-[#3182f6] px-4 text-[15px] font-semibold text-white"
            >
              텔레그램에서 열기
            </a>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setMessage(null);
                start(async () => {
                  const result = await startTelegramLink();
                  if (!result.ok) {
                    setMessage(result.message);
                    return;
                  }
                  setUrl(result.url);
                  setMessage("시작을 누르면 봇이 연결 안내를 보냅니다. 안내가 오면 이 화면도 연결됨으로 바뀝니다.");
                });
              }}
              className="inline-flex h-11 items-center rounded-xl bg-[#3182f6] px-4 text-[15px] font-semibold text-white disabled:opacity-50"
            >
              텔레그램 연결
            </button>
          )}
          {url ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setMessage(null);
                start(async () => {
                  const result = await confirmTelegramLink();
                  setMessage(result.message);
                  if (result.ok) setConnected(true);
                });
              }}
              className="text-[14px] font-semibold text-[#3182f6] disabled:opacity-50"
            >
              연결 확인
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
