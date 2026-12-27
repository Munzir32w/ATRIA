import type { SocialStore } from '../../database/social.js';

export type Tier = 'free' | 'vip' | 'vvip' | 'dev';
export const TIERS: Record<Tier, { label: string; daily: number }> = {
  free: { label: 'Gratis', daily: 10 },
  vip: { label: 'VIP', daily: 100 },
  vvip: { label: 'VVIP', daily: Infinity },
  dev: { label: 'Dev', daily: Infinity },
};

/** Dev = pemilik bot. Selain itu mengikuti `.addvip` / `.addvvip`. */
export const tierOf = (store: SocialStore, user: string, isOwner: boolean): Tier => (isOwner ? 'dev' : (store.tier(user) ?? 'free'));

export function quota(store: SocialStore, user: string, isOwner: boolean, day: string) {
  const tier = tierOf(store, user, isOwner);
  const { daily, label } = TIERS[tier];
  return { tier, label, daily, left: daily === Infinity ? Infinity : Math.max(0, daily - store.limitUsed(user, day)) };
}
