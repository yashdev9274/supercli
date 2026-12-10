"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import { requestJson } from "@/modules/nova-web/api"
import { ChoosePlanModal } from "@/modules/nova-web/components/choose-plan-modal"

type BillingPlanName = "Free" | "Spark" | "Pro" | "Ultra" | null

// The plan rarely changes mid-session; share one in-flight/resolved check
// across every gated surface instead of refetching per click.
let paidPlanPromise: Promise<boolean> | null = null

function fetchPaidPlan(): Promise<boolean> {
  paidPlanPromise ??= requestJson<{ planName?: BillingPlanName }>(
    "/api/nova/settings/billing",
  )
    .then((info) => Boolean(info.planName && info.planName !== "Free"))
    // Fail open on billing outages so paying users are never locked out by a
    // transient error; this is a UX gate, not the enforcement boundary.
    .catch(() => true)
  return paidPlanPromise
}

/**
 * Gates paid Nova features (agents, automations, bot surfaces). Call
 * `await ensurePaid()` before creating one of these; free users get the
 * ChoosePlanModal instead. Render `planModal` once in the view's JSX.
 */
export function usePaidFeatureGate() {
  const [planModalOpen, setPlanModalOpen] = useState(false)
  const paidRef = useRef<boolean | null>(null)

  useEffect(() => {
    void fetchPaidPlan().then((paid) => {
      paidRef.current = paid
    })
  }, [])

  const ensurePaid = useCallback(async (): Promise<boolean> => {
    const paid = paidRef.current ?? (await fetchPaidPlan())
    paidRef.current = paid
    if (paid) return true
    setPlanModalOpen(true)
    return false
  }, [])

  const planModal = (
    <ChoosePlanModal open={planModalOpen} onClose={() => setPlanModalOpen(false)} />
  )

  return { ensurePaid, planModal }
}
