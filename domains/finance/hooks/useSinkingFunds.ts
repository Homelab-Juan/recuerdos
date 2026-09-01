import { useCallback, useEffect, useState } from 'react'
import { useCurrentUserId } from '@/lib/auth'
import { sinkingFundRepository } from '@/lib/repositories'
import { useWriteCount } from '@/lib/repositories/writeCounter'
import type { SinkingFund, SinkingFundFunding } from '@/lib/types/finance'

export function useSinkingFunds() {
  const userId = useCurrentUserId()
  const writes = useWriteCount(['finance_sinking_funds', 'finance_sinking_fund_funding'])
  const [funds, setFunds] = useState<SinkingFund[]>([])
  const [funding, setFunding] = useState<SinkingFundFunding[]>([])
  const [isLoading, setLoading] = useState(true)
  const reload = useCallback(async () => { if (!userId) { setFunds([]); setFunding([]); setLoading(false); return }; setLoading(true); const [nextFunds, nextFunding] = await Promise.all([sinkingFundRepository.list(userId), sinkingFundRepository.listFunding(userId)]); setFunds(nextFunds); setFunding(nextFunding); setLoading(false) }, [userId])
  useEffect(() => { void reload() }, [reload, writes])
  return { userId, funds, funding, isLoading, reload, create: sinkingFundRepository.create, update: sinkingFundRepository.update, archive: sinkingFundRepository.archive, delete: sinkingFundRepository.delete, setFunding: sinkingFundRepository.setFunding }
}
