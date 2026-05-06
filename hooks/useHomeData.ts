import { useHomeData as useHomeDataImpl } from '@/domains/home/hooks/useHomeData';

export type DomainCard = import('@/domains/home/hooks/useHomeData').DomainCard;

export function useHomeData() {
  return useHomeDataImpl();
}
