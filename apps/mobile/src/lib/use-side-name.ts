import { useT } from '@/lib/i18n';
import { sideNames } from '@/lib/umpire-api';

/** The players of a side; "Side A" / "Side B" when they aren't known. */
export function useSideName(matchId: string) {
  const t = useT();
  return (side: 'A' | 'B') => sideNames(matchId)[side] || t('Side {side}', { side });
}
