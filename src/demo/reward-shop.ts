import { DEFAULT_REWARD_CATEGORIES, type RewardOffer, type RewardShopView } from '../types/rewards';

export function demoRewardShop(available: number): RewardShopView {
  const now = new Date().toISOString();
  const examples = [
    ['Choose the music', 5, '🎵', 'Privileges'],
    ['Family board game', 10, '🎲', 'Activities'],
    ['Choose dinner', 15, '🍽️', 'Privileges'],
    ['Family movie night', 20, '🍿', 'Activities'],
    ['Extra screen time', 25, '🎮', 'Privileges'],
    ['Choose dessert', 30, '🧁', 'Treats'],
    ['Homemade pizza night', 40, '🍕', 'Treats'],
    ['Bike ride adventure', 50, '🚲', 'Adventures'],
    ['Choose a weekend activity', 75, '🗺️', 'Activities'],
    ['Ice cream trip', 80, '🍦', 'Treats'],
    ['Small LEGO set', 150, '🧱', 'Toys'],
    ['Big family adventure', 250, '⛰️', 'Adventures'],
  ] as const;
  const offers: RewardOffer[] = examples.map(([name, cost, icon, category], index) => ({
    id: String(index), name, cost, icon, category, description: name, eligibleIds: [],
    archived: false, featured: index === 1 || index === 3 || index === 5 || index === 7,
    requiresApproval: true, createdAt: now, updatedAt: now,
  }));
  return {
    offers: offers.filter((offer) => DEFAULT_REWARD_CATEGORIES.includes(offer.category)),
    wallet: { initialized: true, available, reserved: 0, earned: available, spent: 0, refunded: 0 },
    requests: [],
    transactions: [],
    goal: offers[7],
  };
}
