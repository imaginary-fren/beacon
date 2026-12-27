import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { rewardApi, rewardOperation, type RewardAccess } from '../../api/reward-shop';
import { STAR_CURRENCY, type FamilyMember } from '../../types/family';
import type { OpeningPreview, Reward, RewardShopAdminData } from '../../types/rewards';
import { formatRewardAmount } from '../../utils/reward-amount';
import { useTranslation } from '../../i18n';
import { SettingsToggle } from '../SettingsToggle';
import { ProfileUnlock } from './ProfileUnlock';
import { RewardEditor } from './RewardEditor';
import { useRewardSession } from './RewardSession';
import { RewardApprovalRow } from './RewardApprovalRow';

type Editor = { reward?: Reward; duplicate?: boolean };

export function RewardShopAdmin({ members, currencySymbol, requestToReview, initiallyOpen, demoShopEnabled, onDemoShopChange }: {
  members: FamilyMember[]; currencySymbol: string; requestToReview?: string; initiallyOpen?: boolean;
  demoShopEnabled?: boolean; onDemoShopChange: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const { supported, access, refresh, lock } = useRewardSession();
  const shopSwitchId = useId();
  const kidsSwitchId = useId();
  const [open, setOpen] = useState(Boolean(initiallyOpen || requestToReview));
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  const [tab, setTab] = useState<'queue' | 'catalogue' | 'wallets' | 'settings'>('queue');
  const [data, setData] = useState<RewardShopAdminData | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [selected, setSelected] = useState('');
  const [preview, setPreview] = useState<{ id: string; details: OpeningPreview } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const parent = access.actor?.role === 'parent';

  const load = useCallback(async () => {
    try {
      const result = await rewardApi<RewardShopAdminData | RewardAccess>('admin');
      setData(result.managed && 'catalogue' in result ? result : null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not load Parent Mode.');
    }
  }, []);

  useEffect(() => {
    if (!open || !parent) {
      setData(null);
      setPreview(null);
      setEditor(null);
      return;
    }
    void load();
  }, [open, parent, load, access.revision]);

  async function run(action: string, input: object, lockAfter = false) {
    if (saving.current) return false;
    saving.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await rewardOperation(action, input);
      if (lockAfter) {
        await lock();
        await refresh();
        return true;
      }
      setNotice('Saved.');
      await refresh();
      await load();
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save that change.');
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function saveShopEnabled(enabled: boolean) {
    if (enabled) setOpen(true);
    void run('configure', {
      enabled,
      ...(!access.managed && enabled && { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    });
  }

  function changeKidsMode(enabled: boolean) {
    const setup = enabled && !access.managed;
    if (setup && !window.confirm('Set up managed chores for this household? Existing completions and streaks will be kept. Settings and regular check-offs will require a profile PIN on all devices, even after Kids Mode is turned off. The Reward Shop will stay closed.')) return;
    void run('kids-mode', { enabled, setup, ...(setup && { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }) }, !enabled);
  }

  function changeShopEnabled(enabled: boolean) {
    if (demoShopEnabled !== undefined) onDemoShopChange(enabled);
    else if (parent) saveShopEnabled(enabled);
    else {
      setPendingEnabled(enabled);
      setOpen(true);
    }
  }

  function closeManager() {
    setPendingEnabled(null);
    setOpen(false);
  }

  const child = data?.children.find((entry) => entry.id === selected) ?? data?.children[0];
  const pending = data?.requests.filter((entry) => entry.status === 'pending') ?? [];
  const approved = data?.requests.filter((entry) => entry.status === 'approved') ?? [];
  const fulfilled = data?.requests.filter((entry) => entry.status === 'fulfilled') ?? [];
  const childName = (id: string) => members.find((member) => member.id === id)?.name || 'Former family member';
  const formatAmount = (amount: number) => formatRewardAmount(amount, currencySymbol);

  async function opening(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!child) return;
    const fields = new FormData(event.currentTarget);
    const mode = fields.get('mode');
    const amount = Number(fields.get('amount'));
    if (mode === 'import' && preview?.id !== child.id) {
      setError('Review the historical earnings and payouts before importing.');
      return;
    }
    if (!window.confirm('Set this child’s opening balance? Later corrections go in the wallet history.')) return;
    await run('opening', { childId: child.id, mode, amount });
  }

  async function reviewOpening(id: string) {
    try {
      const details = await rewardApi<OpeningPreview>('opening-preview', { childId: id });
      setPreview({ id, details });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not review historical earnings.');
    }
  }

  if (!supported && demoShopEnabled === undefined) return null;
  return (
    <div className="reward-admin">
      {supported && (
        <div className="settings-row">
          <div>
            <label htmlFor={kidsSwitchId} className="settings-row-label">{t('kids.title')} on this browser</label>
            <div className="settings-row-sublabel">Anyone using this display can choose any child, claim and complete chores and, when the shop is open, view their wallet and request rewards without a PIN.</div>
          </div>
          {parent ? (
            <SettingsToggle id={kidsSwitchId} checked={!!access.kidsMode} disabled={busy} onChange={changeKidsMode} />
          ) : <button type="button" onClick={() => setOpen(true)}>Unlock Parent Mode</button>}
        </div>
      )}
      <div className="settings-row">
        <div>
          <label htmlFor={shopSwitchId} className="settings-row-label">{t('settings.chores.shopEnabled')}</label>
          <div className="settings-row-sublabel">{t('settings.chores.shopEnabledDescription')}</div>
        </div>
        <SettingsToggle id={shopSwitchId} checked={demoShopEnabled ?? access.enabled} disabled={busy} onChange={changeShopEnabled} />
      </div>
      {supported && (
        <div className="settings-row"><div><h2>Reward Shop</h2><p>Manage rewards, requests and wallets.</p></div>
          <button type="button" onClick={open ? closeManager : () => setOpen(true)}>{open ? 'Close' : parent && access.pendingCount ? `Manage Reward Shop (${access.pendingCount} pending)` : 'Manage Reward Shop'}</button>
        </div>
      )}
      {error && <p role="alert" className="reward-error">{error}</p>}{notice && <p role="status">{notice}</p>}
      {open && !parent && <ProfileUnlock members={members} role="parent" onClose={closeManager}
        onUnlocked={() => {
          if (pendingEnabled !== null) saveShopEnabled(pendingEnabled);
          setPendingEnabled(null);
        }} />}
      {open && parent && (
        <>
          <div className="reward-admin-actions"><strong>Parent Mode</strong><button onClick={() => void lock().catch(() => setError('Could not lock this session.'))}>Lock Parent Mode</button></div>
          {data && (
            <>
              <nav className="reward-admin-actions" aria-label="Reward Shop administration">
                <button aria-pressed={tab === 'queue'} onClick={() => setTab('queue')}>Requests ({pending.length})</button>
                <button aria-pressed={tab === 'catalogue'} onClick={() => setTab('catalogue')}>Catalogue</button>
                <button aria-pressed={tab === 'wallets'} onClick={() => setTab('wallets')}>Wallets</button>
                <button aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}>Shop settings</button>
              </nav>
              {!data.enabled && <p>The Shop is closed. You can still manage the catalogue and wallet setup.</p>}
              {tab === 'queue' && (
                <>
                  <h3>{pending.length} pending · {approved.length} awaiting fulfilment</h3>
                  {[...pending, ...approved, ...fulfilled].map((entry) => (
                    <RewardApprovalRow key={entry.id} request={entry} name={childName(entry.childId)}
                      avatar={members.find((member) => member.id === entry.childId)?.avatar}
                      onTransition={(input) => void run('transition', input)} review={entry.id === requestToReview}
                      currencySymbol={currencySymbol} disabled={!access.enabled || busy} />
                  ))}
                  <h3>Recent activity</h3>
                  {data.requests.length === 0 && <p>No reward requests yet.</p>}
                  {data.requests.slice(-10).reverse().map((entry) => <p key={entry.id}>{childName(entry.childId)} · {entry.rewardName} · {entry.status}</p>)}
                  <h3>Savings goals</h3>
                  {data.children.map(({ id, avatar, name, goal, wallet }) => goal && (
                    <p key={id}>{avatar} {name} · {goal.name} · {formatAmount(wallet.available)} / {formatAmount(goal.cost)}</p>
                  ))}
                </>
              )}
              {tab === 'catalogue' && (
                <>
                  <button onClick={() => setEditor({})}>New reward</button>
                  {editor && <RewardEditor key={`${editor.reward?.id || 'new'}-${editor.duplicate}`} reward={editor.reward} duplicate={editor.duplicate} data={data} currencySymbol={currencySymbol}
                    onSave={(input) => run('catalogue', input)} onClose={() => setEditor(null)} />}
                  {data.catalogue.map((reward) => <article className="reward-admin-row" key={reward.id}>
                    <div><strong>{reward.icon} {reward.name}</strong><p>{reward.category} · {formatAmount(reward.cost)}{reward.archived ? ' · Archived' : ''}</p></div>
                    <div className="reward-admin-actions"><button onClick={() => setEditor({ reward })}>Edit</button><button onClick={() => setEditor({ reward, duplicate: true })}>Duplicate</button>
                      <button onClick={() => void run('catalogue', { ...reward, archived: !reward.archived })}>{reward.archived ? 'Restore' : 'Archive'}</button></div>
                  </article>)}
                  <form className="reward-admin-fields" onSubmit={(event) => {
                    event.preventDefault();
                    const categories = String(new FormData(event.currentTarget).get('categories')).split(',').map((name) => name.trim()).filter(Boolean);
                    void run('categories', { categories });
                  }}>
                    <label>Categories, separated by commas<input name="categories" defaultValue={data.categories.join(', ')} required /></label><button>Save categories</button>
                  </form>
                </>
              )}
              {tab === 'wallets' && (
                <>
                  {data.children.map((entry) => <p key={entry.id}>{entry.avatar} {entry.name} · {formatAmount(entry.wallet.available)} available · {formatAmount(entry.wallet.reserved)} reserved</p>)}
                  <label>Child<select value={child?.id || ''} onChange={(event) => setSelected(event.target.value)}>{data.children.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
                  {child && !child.wallet.initialized && <form key={child.id} className="reward-admin-fields" onSubmit={(event) => void opening(event)}>
                    <label>Opening balance<select name="mode"><option value="zero">Start at zero</option><option value="import">Import verified historical earnings</option><option value="custom">Set a custom opening balance</option></select></label>
                    <label>Custom amount ({currencySymbol})<input name="amount" type="number" min="0" max="1000000" step="0.01" defaultValue="0" /></label>
                    <div className="reward-admin-actions"><button type="button" onClick={() => void reviewOpening(child.id)}>Review earnings and payouts</button><button type="submit">Set up wallet</button></div>
                    {preview?.id === child.id && (
                      <div className="reward-notice">
                        <div><p>{formatAmount(preview.details.knownEarned)} verified earnings · {formatAmount(preview.details.paidStars)} verified payouts</p>
                          <p>{preview.details.ambiguous} check-offs and {preview.details.ambiguousPayouts} payouts have unverified amounts.</p>
                          {preview.details.payouts.map((payout, index) => <p key={index}>{payout.paid_at ? new Date(payout.paid_at).toLocaleDateString() : 'Date unknown'} · {payout.reward_unit === 'stars' ? formatRewardAmount(payout.amount_stars ?? 0, STAR_CURRENCY) : `${payout.amount_cents ?? 0} legacy cents`}</p>)}
                        </div>
                      </div>
                    )}
                  </form>}
                  {child?.wallet.initialized && <>
                    <form key={child.id} className="reward-admin-fields" onSubmit={(event) => {
                      event.preventDefault();
                      const fields = new FormData(event.currentTarget);
                      const amount = Number(fields.get('amount'));
                      const resulting = child.wallet.available + amount;
                      if (window.confirm(`Adjust ${child.name}’s wallet by ${formatAmount(amount)}? Resulting available balance: ${formatAmount(resulting)}.`)) {
                        void run('adjust', { childId: child.id, amount, reason: fields.get('reason'), bonus: fields.has('bonus') });
                      }
                    }}>
                      <label>Adjustment ({currencySymbol})<input name="amount" type="number" min="-1000000" max="1000000" step="0.01" required /></label>
                      <label>Reason<input name="reason" maxLength={240} required /></label>
                      <label><input type="checkbox" name="bonus" /> Record as a bonus</label>
                      <button>Review adjustment</button>
                    </form>
                    <h3>Wallet history</h3>
                    {child.transactions.slice().reverse().map((entry) => <p key={entry.id}>{entry.reason || entry.type} · {formatAmount(entry.amount)} · {new Date(entry.timestamp).toLocaleString()}</p>)}
                  </>}
                </>
              )}
              {tab === 'settings' && (
                <form className="reward-admin-fields" onSubmit={(event) => {
                  event.preventDefault();
                  const fields = new FormData(event.currentTarget);
                  void run('configure', { hideUnaffordable: fields.has('hide'), notifications: fields.has('notifications'),
                    parentTimeoutMinutes: Number(fields.get('timeout')), timeZone: fields.get('timezone') });
                }}>
                  <label><input type="checkbox" name="hide" defaultChecked={data.hideUnaffordable} /> Hide rewards children cannot afford</label>
                  <label><input type="checkbox" name="notifications" defaultChecked={data.notifications} /> Send Reward Shop events to Home Assistant</label>
                  <label>Parent PIN session timeout (minutes)<input name="timeout" type="number" min="1" max="60" defaultValue={data.parentTimeoutMinutes} required /></label>
                  <label>Household timezone<input name="timezone" defaultValue={data.timeZone} required /></label>
                  <button>Save Shop settings</button>
                </form>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
