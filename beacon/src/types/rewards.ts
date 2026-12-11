export const DEFAULT_REWARD_CATEGORIES = ['Privileges', 'Activities', 'Treats', 'Adventures', 'Toys', 'Other'];

export interface Reward {
  id: string;
  name: string;
  description: string;
  icon: string;
  image?: string;
  category: string;
  cost: number;
  eligibleIds: string[];
  archived: boolean;
  featured: boolean;
  requiresApproval: boolean;
  startsAt?: string;
  endsAt?: string;
  stock?: number;
  childLimit?: number;
  globalLimit?: number;
  cooldownDays?: number;
  createdAt: string;
  updatedAt: string;
}

export type RewardStatus = 'pending' | 'approved' | 'fulfilled' | 'declined' | 'cancelled' | 'refunded';

export interface RewardRequest {
  id: string;
  childId: string;
  rewardId: string;
  rewardName: string;
  price: number;
  status: RewardStatus;
  createdAt: string;
  approvedAt?: string;
  declinedAt?: string;
  fulfilledAt?: string;
  refundedAt?: string;
  parentId?: string;
  note?: string;
  transactions: string[];
}

export interface StarTransaction {
  id: string;
  childId: string;
  type: 'opening' | 'earned' | 'reversal' | 'bonus' | 'adjustment' | 'reserve' | 'release' | 'spend' | 'refund';
  amount: number;
  source: string;
  timestamp: string;
  actorId?: string;
  reason?: string;
}

export interface StarWallet {
  initialized: boolean;
  available: number;
  reserved: number;
  earned: number;
  spent: number;
  refunded: number;
}

export interface RewardOffer extends Reward {
  unavailable?: string;
}

export interface RewardShopView {
  wallet: StarWallet;
  offers: RewardOffer[];
  requests: RewardRequest[];
  transactions: StarTransaction[];
  goal: RewardOffer | null;
}
