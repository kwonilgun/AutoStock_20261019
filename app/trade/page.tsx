import { DesignatedBuy } from "@/components/trade/DesignatedBuy";
import { loadDesignatedDesk } from "@/lib/server/designated-trade";

export default async function TradePage() {
  const desk = await loadDesignatedDesk();

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-3">
      <header className="px-1 pt-1">
        <h1 className="text-[22px] font-bold tracking-tight text-[#191f28]">자동매매</h1>
        <p className="mt-1 text-[14px] leading-6 text-[#6b7684]">현재가 기준 지정가 매수. 설정에 저장한 토스증권 키로 이 서버에서 계산하고 전송합니다.</p>
      </header>
      <DesignatedBuy desk={desk} />
    </div>
  );
}
