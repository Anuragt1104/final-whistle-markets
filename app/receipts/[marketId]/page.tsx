"use client";

import { useParams } from "next/navigation";
import Link from "next/link";
import { useApiData } from "@/components/useApiData";
import { ProofReceipt } from "@/components/ProofReceipt";
import { Spinner } from "@/components/ui";
import type { ReceiptDTO } from "@/lib/dto";

export default function ReceiptPage() {
  const { marketId } = useParams<{ marketId: string }>();
  const { data, error, loading } = useApiData<{ receipt: ReceiptDTO }>(
    `/api/receipts?marketId=${marketId}`,
  );

  return (
    <div className="space-y-4">
      <Link href={`/matches/${data?.receipt.fixtureId ?? ""}`} className="text-sm text-chalk/50 hover:text-chalk">
        ← Back to match
      </Link>
      {loading && (
        <div className="flex items-center gap-2 text-chalk/50">
          <Spinner /> Loading receipt…
        </div>
      )}
      {error && (
        <div className="card border-orange-500/20 bg-orange-500/5 p-6 text-sm text-orange-300">
          {error} — this market may not be settled yet.{" "}
          <Link href="/keeper" className="underline">
            Go to keeper
          </Link>
        </div>
      )}
      {data?.receipt && <ProofReceipt receipt={data.receipt} />}
    </div>
  );
}
