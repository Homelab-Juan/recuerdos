import { useCallback, useMemo, useState } from 'react'
import { useEffect } from 'react'
import { getItem, setItem } from '@/lib/kvStore'
import { useCurrentUserId } from '@/lib/auth'
import { userPreferencesRepository } from '@/lib/repositories'
import {
  DEFAULT_WEALTH_ALLOCATION_PRIORITY,
  type WealthAllocationPriority,
} from '@/lib/finance/wealthAllocationPriority'
import type { WealthPillar } from '@/lib/types/wealth'

const priorityKey = (pillar: WealthPillar) => `finance.wealth.allocation.priority.${pillar}`
const goalsKey = (pillar: WealthPillar) => `finance.wealth.allocation.goals.${pillar}`
const priorityPreferenceKey = (pillar: WealthPillar) => `wealthAllocationPriority:${pillar}`
const goalsPreferenceKey = (pillar: WealthPillar) => `wealthAllocationGoals:${pillar}`

export function useWealthAllocationPriority(
  pillar: WealthPillar,
  goalIds: readonly string[],
) {
  const userId = useCurrentUserId()
  const [priority, setPriorityState] = useState<WealthAllocationPriority[]>(() => {
    const saved = getItem<WealthAllocationPriority[]>(priorityKey(pillar))
    const valid = saved?.filter((item) => DEFAULT_WEALTH_ALLOCATION_PRIORITY.includes(item)) ?? []
    const unique = valid.filter((item, index, items) => items.indexOf(item) === index)
    return unique.length === DEFAULT_WEALTH_ALLOCATION_PRIORITY.length
      ? unique
      : DEFAULT_WEALTH_ALLOCATION_PRIORITY
  })
  const [selectedGoalIds, setSelectedGoalIds] = useState<string[]>(() => {
    const saved = getItem<string[]>(goalsKey(pillar))
    return saved ?? goalIds.slice()
  })

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    void Promise.all([
      userPreferencesRepository.get(priorityPreferenceKey(pillar), userId),
      userPreferencesRepository.get(goalsPreferenceKey(pillar), userId),
    ]).then(([savedPriority, savedGoals]) => {
      if (cancelled) return
      try {
        if (savedPriority) {
          const parsed = JSON.parse(savedPriority) as WealthAllocationPriority[]
          const valid = parsed.filter((item) => DEFAULT_WEALTH_ALLOCATION_PRIORITY.includes(item))
          if (valid.length === DEFAULT_WEALTH_ALLOCATION_PRIORITY.length && new Set(valid).size === DEFAULT_WEALTH_ALLOCATION_PRIORITY.length) setPriorityState(valid)
        }
        if (savedGoals) setSelectedGoalIds(JSON.parse(savedGoals) as string[])
      } catch {
        // Keep the local/default order when an older preference is malformed.
      }
    })
    return () => { cancelled = true }
  }, [pillar, userId])

  const availableGoalIds = useMemo(() => new Set(goalIds), [goalIds])
  const selected = useMemo(
    () => selectedGoalIds.filter((id) => availableGoalIds.has(id)),
    [availableGoalIds, selectedGoalIds],
  )

  const setPriority = useCallback((next: WealthAllocationPriority[]) => {
    setPriorityState(next)
    setItem(priorityKey(pillar), next)
    if (userId) void userPreferencesRepository.set(priorityPreferenceKey(pillar), JSON.stringify(next), userId)
  }, [pillar, userId])

  const setSelected = useCallback((next: string[]) => {
    setSelectedGoalIds(next)
    setItem(goalsKey(pillar), next)
    if (userId) void userPreferencesRepository.set(goalsPreferenceKey(pillar), JSON.stringify(next), userId)
  }, [pillar, userId])

  const addGoal = useCallback((id: string) => {
    if (!selected.includes(id)) setSelected([...selected, id])
  }, [selected, setSelected])

  const removeGoal = useCallback((id: string) => {
    setSelected(selected.filter((candidate) => candidate !== id))
  }, [selected, setSelected])

  return { priority, setPriority, selectedGoalIds: selected, setSelectedGoalIds: setSelected, addGoal, removeGoal }
}
