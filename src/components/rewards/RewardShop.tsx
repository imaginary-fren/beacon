import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, Check, Gift, Lock, Star, Target, Wallet } from 'lucide-react';
import { STAR_CURRENCY, type FamilyMember } from '../../types/family';
import type { RewardOffer, RewardShopView, RewardStatus } from '../../types/rewards';
import { formatRewardAmount } from '../../utils/reward-amount';

interface Props {
  member: FamilyMember;
  view: RewardShopView;
  currencySymbol: string;
  hideUnaffordable?: boolean;
  animations?: boolean;
  onClose: () => void;
  onRequest: (id: string) => Promise<void>;
  onCancel: (id: string) => Promise<void>;
  onGoal: (id: string | null) => Promise<void>;
  onSwitch?: () => void;
  onPreviewParent?: () => void;
}

const statusLabels: Record<RewardStatus, string> = {
  pending: 'Waiting for a parent',
  approved: 'Approved!',
  fulfilled: 'Reward received',
  declined: 'Request declined',
  cancelled: 'Request cancelled',
  refunded: 'Refunded',
};

function RewardArt({ reward }: { reward: RewardOffer }) {
  return reward.image ? <img src={reward.image} alt="" /> : <span aria-hidden="true">{reward.icon}</span>;
}

export function RewardShop({ member, view, currencySymbol, hideUnaffordable, animations = true, onClose, onRequest, onCancel, onGoal, onSwitch, onPreviewParent }: Props) {
  const [category, setCategory] = useState('');
  const [history, setHistory] = useState(false);
  const [selected, setSelected] = useState<RewardOffer | null>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [sound, setSound] = useState(() => {
    try { return localStorage.getItem('beacon_reward_sound') === 'on'; } catch { return false; }
  });
  const audio = useRef<AudioContext | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const confirmationId = useId();
  const saving = useRef(false);
  const { wallet, offers, requests, transactions, goal } = view;
  const formatAmount = (amount: number) => formatRewardAmount(amount, currencySymbol);
  const CurrencyIcon = currencySymbol === STAR_CURRENCY ? Star : Wallet;
  const lastEarned = useRef(wallet.earned);
  const [starsCollected, setStarsCollected] = useState(false);
  const categories = Array.from(new Set(offers.map((offer) => offer.category)));
  const visible = offers.filter((offer) => (!category || category === offer.category)
    && (!hideUnaffordable || offer.cost <= wallet.available));
  const featured = visible.filter((offer) => offer.featured);
  const remaining = goal ? Math.max(0, goal.cost - wallet.available) : 0;

  useEffect(() => {
    const modal = dialog.current;
    if (!selected || !modal || modal.open) return;
    const previousFocus = document.activeElement;
    if (typeof modal.showModal === 'function') modal.showModal();
    else modal.setAttribute('open', '');
    return () => {
      if (typeof modal.close === 'function' && modal.open) modal.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [selected]);

  useEffect(() => {
    const gained = wallet.earned > lastEarned.current;
    lastEarned.current = wallet.earned;
    if (!gained) {
      setStarsCollected(false);
      return;
    }
    setStarsCollected(true);
    const timer = window.setTimeout(() => setStarsCollected(false), 1500);
    return () => window.clearTimeout(timer);
  }, [wallet.earned]);

  useEffect(() => () => { if (audio.current) void audio.current.close().catch(() => {}); }, []);

  async function playSound() {
    try {
      const context = audio.current ??= new AudioContext();
      if (context.state === 'suspended') await context.resume();
      const start = context.currentTime;
      for (const [index, pitch] of [523.25, 659.25, 783.99].entries()) {
        const oscillator = context.createOscillator();
        const volume = context.createGain();
        const time = start + index * 0.065;
        oscillator.frequency.setValueAtTime(pitch, time);
        volume.gain.setValueAtTime(0.09, time);
        volume.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
        oscillator.connect(volume).connect(context.destination);
        oscillator.start(time);
        oscillator.stop(time + 0.17);
      }
    } catch { /* Sound is optional on browsers without Web Audio. */ }
  }

  function toggleSound() {
    const next = !sound;
    setSound(next);
    try { localStorage.setItem('beacon_reward_sound', next ? 'on' : 'off'); } catch { /* Device storage is optional. */ }
    if (next) void playSound();
  }

  async function run(action: () => Promise<void>, success: string, celebrate = false) {
    if (saving.current) return;
    saving.current = true;
    setPending(true);
    setError('');
    setMessage('');
    try {
      await action();
      setMessage(success);
      setSelected(null);
      if (celebrate && sound) void playSound();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'We couldn’t save that. Please try again.');
    } finally {
      saving.current = false;
      setPending(false);
    }
  }

  function card(reward: RewardOffer) {
    const waiting = requests.some((request) => request.rewardId === reward.id && request.status === 'pending');
    const shortfall = Math.max(0, reward.cost - wallet.available);
    const locked = !wallet.initialized || Boolean(reward.unavailable);
    return (
      <article key={reward.id} className="reward-card">
        <div className="reward-art"><RewardArt reward={reward} /></div>
        <div className="reward-card-details">
          <span className="reward-category">{reward.category}</span>
          <h3>{reward.name}</h3>
          <div className="reward-price">{formatAmount(reward.cost)}</div>
          {reward.unavailable ? <p>{reward.unavailable}</p> : shortfall > 0 && <p>{formatAmount(shortfall)} more to go</p>}
          <button type="button" disabled={locked || waiting || pending} onClick={() => setSelected(reward)}>
            {waiting ? 'Awaiting approval' : locked ? <><Lock size={16} /> Unavailable</> : shortfall ? 'Keep saving' : 'Get reward'}
          </button>
        </div>
      </article>
    );
  }

  return (
    <section className="reward-shop" data-motion={animations ? 'enabled' : 'off'} aria-label="Reward Shop">
      <header className="reward-shop-header">
        <div className="reward-shop-nav">
          <button type="button" onClick={onClose}><ArrowLeft size={19} /> Back</button>
          {onSwitch && <button type="button" onClick={onSwitch}>Switch profile</button>}
          {onPreviewParent && <button type="button" onClick={onPreviewParent}>Preview Parent Mode</button>}
          <button type="button" onClick={toggleSound} aria-pressed={sound}>Sound</button>
          <button type="button" aria-pressed={history} onClick={() => setHistory(!history)}><Wallet size={19} /> {history ? 'Shop' : 'My Rewards'}</button>
        </div>
        <div className="reward-shop-intro">
          <div className="reward-profile">
            <span className="reward-avatar" aria-hidden="true">{/^(https?:\/\/|data:image\/)/i.test(member.avatar) ? <img src={member.avatar} alt="" /> : member.avatar}</span>
            <div><p>{member.name}’s adventure</p><h1>{history ? 'My Rewards' : 'Reward Shop'}</h1></div>
          </div>
          <div className={`reward-wallet${starsCollected ? ' reward-wallet--collected' : ''}`}><CurrencyIcon aria-hidden="true" /><div aria-live="polite"><strong>{formatAmount(wallet.available)}</strong><span>Available balance</span>{wallet.reserved > 0 && <span>{formatAmount(wallet.reserved)} reserved</span>}</div></div>
        </div>
      </header>
      <div className="reward-shop-body">
        {message && <p role="status" className="reward-notice"><Check size={20} /> {message}</p>}
        {error && !selected && <p role="alert" className="reward-error">{error}</p>}
        {!wallet.initialized && <p className="reward-notice">Ask a parent to set up your reward wallet.</p>}
        {history ? (
          <div className="reward-history">
            <section><h2>Your rewards</h2>
              {requests.length === 0 && <p>Your requests will show up here.</p>}
              {requests.map((request) => (
                <article className="reward-history-row" key={request.id}>
                  <div><strong>{request.rewardName}</strong><p>{statusLabels[request.status]} · {formatAmount(request.price)}</p>{request.note && <p>{request.note}</p>}</div>
                  {request.status === 'pending' && <button disabled={pending} onClick={() => void run(() => onCancel(request.id), 'Request cancelled. The amount is back in your available balance.')}>Cancel</button>}
                </article>
              ))}
            </section>
            <section><h2>Reward wallet</h2><p>{formatAmount(wallet.available)} available · {formatAmount(wallet.reserved)} reserved · {formatAmount(wallet.spent)} spent · {formatAmount(wallet.refunded)} returned</p>
              {transactions.length === 0 && <p>Your wallet activity will show up here.</p>}
              {transactions.slice().reverse().map((transaction) => <article className="reward-history-row" key={transaction.id}><div><strong>{transaction.reason || transaction.type.replace(/_/g, ' ')}</strong><p>{new Date(transaction.timestamp).toLocaleDateString()}</p></div><span>{formatAmount(transaction.amount)}</span></article>)}
            </section>
          </div>
        ) : (
          <>
            {goal && (
              <section className={`reward-goal${!remaining && !goal.unavailable ? ' reward-goal--reached' : ''}`}>
                <div className="reward-goal-art"><RewardArt reward={goal} /></div>
                <div><span className="reward-category"><Target size={16} /> Your savings goal</span><h2>{goal.name}</h2>
                  <p role="status">{goal.unavailable ?? (remaining ? `${formatAmount(remaining)} more to go` : 'You reached your goal!')}</p>
                  <progress aria-label="Savings goal progress" max={goal.cost} value={Math.min(wallet.available, goal.cost)} />
                  <span>{formatAmount(wallet.available)} of {formatAmount(goal.cost)} · {Math.floor(Math.min(1, wallet.available / goal.cost) * 100)}%</span>
                </div>
                <button disabled={pending} type="button" onClick={() => void run(() => onGoal(null), 'Savings goal removed.')}>Remove goal</button>
              </section>
            )}
            <nav className="reward-filters" aria-label="Reward categories">
              {['', ...categories].map((name) => <button type="button" key={name} aria-pressed={name === category} onClick={() => setCategory(name)}>{name || 'All rewards'}</button>)}
            </nav>
            {visible.length === 0 && <div className="reward-empty"><Gift size={32} /><p>{category ? 'No rewards in this category yet.' : 'Rewards will appear here when a parent adds them.'}</p></div>}
            {featured.length > 0 && <section><h2>Featured rewards</h2><div className="reward-grid">{featured.map(card)}</div></section>}
            {visible.some((reward) => !reward.featured) && <section><h2>{category || 'Explore rewards'}</h2><div className="reward-grid">{visible.filter((reward) => !reward.featured).map(card)}</div></section>}
          </>
        )}
      </div>
      {selected && (
        <dialog className="reward-dialog" ref={dialog} aria-labelledby={confirmationId} onCancel={(event) => { event.preventDefault(); if (!pending) setSelected(null); }}>
          <div className="reward-goal-art"><RewardArt reward={selected} /></div>
          <h2 id={confirmationId}>{selected.name}</h2><p>{selected.description}</p>
          <dl><div><dt>Price</dt><dd>{formatAmount(selected.cost)}</dd></div><div><dt>Available now</dt><dd>{formatAmount(wallet.available)}</dd></div>
            {selected.cost <= wallet.available && <div><dt>Available after request</dt><dd>{formatAmount(wallet.available - selected.cost)}</dd></div>}
          </dl>
          {error && <p role="alert" className="reward-error">{error}</p>}
          <div className="reward-dialog-actions">
            <button type="button" autoFocus disabled={pending} onClick={() => { setSelected(null); setError(''); }}>Back</button>
            <button type="button" disabled={pending} onClick={() => void run(() => onGoal(selected.id), 'Savings goal set!')}>Set as goal</button>
            {selected.cost <= wallet.available && <button type="button" className="reward-primary" disabled={pending || Boolean(selected.unavailable)} onClick={() => void run(() => onRequest(selected.id), 'Reward requested!', true)}>Confirm request</button>}
          </div>
        </dialog>
      )}
    </section>
  );
}
