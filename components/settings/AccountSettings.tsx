import Link from "next/link";
import { PickPrefsForm } from "@/components/recommend/PickPrefsForm";
import { DeleteAccountRow } from "@/components/settings/DeleteAccountForm";
import { ModelEngineForm } from "@/components/settings/ModelEngineForm";
import { PasswordSettingRow } from "@/components/settings/SettingsPasswordForm";
import { TelegramAlert } from "@/components/settings/TelegramAlert";
import { KbKeyForm } from "@/components/settings/KbKeyForm";
import { KisKeyForm } from "@/components/settings/KisKeyForm";
import { TossKeyForm } from "@/components/settings/TossKeyForm";
import type { PickPrefs } from "@/lib/engine/pick-prefs";
import type { PickPlanWeeks } from "@/lib/engine/pick-schedule";
import type { PickEngine } from "@/lib/pick-engine";
import { getCurrentUser } from "@/lib/server/session";
import { readTelegramLink } from "@/lib/server/telegram-actions";
import { readKbKeyMask } from "@/lib/server/kb-keys";
import { readKisKeyMask } from "@/lib/server/kis-keys";
import { readTossKeyMask } from "@/lib/server/toss-keys";

export async function AccountSettings({
  email,
  prefs,
  planWeeks,
  pickEngine,
  weightEngine,
  sparkModel,
}: {
  email: string;
  prefs: PickPrefs | null | undefined;
  planWeeks: PickPlanWeeks;
  pickEngine?: PickEngine;
  weightEngine?: PickEngine;
  sparkModel?: string | null;
}) {
  const user = await getCurrentUser();
  const telegram = user?.role === "user" ? await readTelegramLink(user.id) : null;
  const toss = user?.role === "user" ? await readTossKeyMask(user.id) : null;
  const kis = user?.role === "user" ? await readKisKeyMask(user.id) : null;
  const kb = user?.role === "user" ? await readKbKeyMask(user.id) : null;

  return (
    <>
      <section className="rounded-[22px] bg-white px-5 py-5">
        <p className="text-[13px] font-medium text-[#8b95a1]">로그인 계정</p>
        <p className="mt-1 truncate text-[17px] font-bold text-[#191f28]">{email}</p>
      </section>

      {telegram ? (
        <TelegramAlert
          linked={telegram.linked}
          botReady={telegram.botReady}
          botLast4={telegram.botLast4}
          botId={telegram.botId}
          over={telegram.over}
          under={telegram.under}
          morning={telegram.morning}
          afternoon={telegram.afternoon}
        />
      ) : null}

      {user?.role === "user" ? <TossKeyForm saved={toss} /> : null}
      {user?.role === "user" ? <KisKeyForm saved={kis} /> : null}
      {user?.role === "user" ? <KbKeyForm saved={kb} /> : null}

      {pickEngine && weightEngine ? (
        <ModelEngineForm pickEngine={pickEngine} weightEngine={weightEngine} sparkModel={sparkModel ?? null} />
      ) : null}

      {prefs !== undefined ? <PickPrefsForm initial={prefs} planWeeks={planWeeks} intent="edit" folder /> : null}

      <section className="divide-y divide-[#f2f4f6] rounded-[22px] bg-white px-5 py-2">
        <Link href="/settings/manual" className="flex w-full items-center justify-between py-3 text-left">
          <span className="text-[16px] font-semibold text-[#191f28]">사용자 매뉴얼</span>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden className="text-[#b0b8c1]">
            <path d="m9 6 6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
        <PasswordSettingRow />
      </section>

      <section className="mt-6 rounded-[22px] bg-white px-5 py-2">
        <DeleteAccountRow />
      </section>
    </>
  );
}
