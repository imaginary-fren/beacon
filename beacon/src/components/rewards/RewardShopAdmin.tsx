import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { rewardApi, rewardOperation, type RewardAccess } from '../../api/reward-shop';
import type { FamilyMember } from '../../types/family';
import type { OpeningPreview, Reward, RewardRequest, RewardShopAdminData } from '../../types/rewards';
import { ProfileUnlock } from './ProfileUnlock';
import { RewardEditor } from './RewardEditor';
import { useRewardSession } from './RewardSession';

type Editor = { reward?: Reward; duplicate?: boolean };

function ApprovalRow({ request, name, run }: {
  request: RewardRequest; name: string; run: (action: string, input: object) => Promise<boolean>;
}) {
  const note = useRef<HTMLInputElement>(null);
  const change = (status: string, correction = false) => void run('transition', {
    id: request.id, status, note: note.current?.value || '', correction,
  });
  return (
    <article className="reward-admin-row">
      <div><strong>{request.rewardName}</strong><p>{name} · {request.price} stars · {new Date(request.createdAt).toLocaleDateString()} · {request.status}</p></div>
      <div className="reward-admin-actions">
        <input ref={note} aria-label="Parent note" maxLength={240} placeholder={request.status === 'fulfilled' ? 'Correction reason' : 'Optional note'} />
        {request.status === 'pending' && <><button onClick={() => change('approved')}>Approve</button><button onClick={() => change('declined')}>Decline</button></>}
        {request.status === 'approved' && <><button onClick={() => change('fulfilled')}>Mark fulfilled</button><button onClick={() => change('refunded')}>Refund</button></>}
        {request.status === 'fulfilled' && <button onClick={() => {
          if (note.current?.value.trim() && window.confirm('Return the stars for this fulfilled reward?')) change('refunded', true);
        }}>Refund as correction</button>}
      </div>
    </article>
  );
}

export function RewardShopAdmin({ members, starsConfigured }: { members: FamilyMember[]; starsConfigured: boolean }) {
  const { supported, access, refresh, lock } = useRewardSession();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'queue' | 'catalogue' | 'wallets' | 'settings'>('queue');
  const [data, setData] = useState<RewardShopAdminData | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [selected, setSelected] = useState('');
  const [preview, setPreview] = useState<{ id: string; details: OpeningPreview } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const saving = useRef(false);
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

  async function run(action: string, input: object) {
    if (saving.current) return false;
    saving.current = true;
    setError('');
    setNotice('');
    try {
      await rewardOperation(action, input);
      setNotice('Saved.');
      await refresh();
      await load();
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save that change.');
      return false;
    } finally {
      saving.current = false;
    }
  }

  const child = data?.children.find((entry) => entry.id === selected) ?? data?.children[0];
  const pending = data?.requests.filter((entry) => entry.status === 'pending') ?? [];
  const approved = data?.requests.filter((entry) => entry.status === 'approved') ?? [];
  const fulfilled = data?.requests.filter((entry) => entry.status === 'fulfilled') ?? [];
  const childName = (id: string) => members.find((member) => member.id === id)?.name || 'Former family member';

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

  if (!supported) return null;
  return (
    <div className="reward-admin">
      <div className="settings-row"><div><h2>Reward Shop</h2><p>Manage rewards, requests and star wallets.</p></div>
        <button type="button" onClick={() => setOpen(!open)}>{open ? 'Close' : parent && access.pendingCount ? `Manage Reward Shop (${access.pendingCount} pending)` : 'Manage Reward Shop'}</button>
      </div>
      {open && !parent && <ProfileUnlock members={members} role="parent" onClose={() => setOpen(false)} />}
      {open && parent && (
        <>
          <div className="reward-admin-actions"><strong>Parent Mode</strong><button onClick={() => void lock().catch(() => setError('Could not lock this session.'))}>Lock Parent Mode</button></div>
          {error && <p role="alert" className="reward-error">{error}</p>}{notice && <p role="status">{notice}</p>}
          {!data ? (
            <p><button onClick={() => void run('configure', { enabled: true, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })}>Enable Reward Shop</button></p>
          ) : (
            <>
              <nav className="reward-admin-actions" aria-label="Reward Shop administration">
                <button aria-pressed={tab === 'queue'} onClick={() => setTab('queue')}>Requests ({pending.length})</button>
                <button aria-pressed={tab === 'catalogue'} onClick={() => setTab('catalogue')}>Catalogue</button>
                <button aria-pressed={tab === 'wallets'} onClick={() => setTab('wallets')}>Star wallets</button>
                <button aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}>Shop settings</button>
              </nav>
              {!data.enabled && <p>The Shop is closed. You can still manage the catalogue and wallet setup.</p>}
              {tab === 'queue' && (
                <>
                  <h3>{pending.length} pending · {approved.length} awaiting fulfilment</h3>
                  {[...pending, ...approved, ...fulfilled].map((entry) => <ApprovalRow key={entry.id} request={entry} name={childName(entry.childId)} run={run} />)}
                  <h3>Recent activity</h3>
                  {data.requests.length === 0 && <p>No reward requests yet.</p>}
                  {data.requests.slice(-10).reverse().map((entry) => <p key={entry.id}>{childName(entry.childId)} · {entry.rewardName} · {entry.status}</p>)}
                  <h3>Savings goals</h3>
                  {data.children.filter((entry) => entry.goal).map((entry) => <p key={entry.id}>{entry.avatar} {entry.name} · {entry.goal?.name} · {entry.wallet.available} / {entry.goal?.cost} stars</p>)}
                </>
              )}
              {tab === 'catalogue' && (
                <>
                  <button onClick={() => setEditor({})}>New reward</button>
                  {editor && <RewardEditor key={`${editor.reward?.id || 'new'}-${editor.duplicate}`} reward={editor.reward} duplicate={editor.duplicate} data={data}
                    onSave={(input) => run('catalogue', input)} onClose={() => setEditor(null)} />}
                  {data.catalogue.map((reward) => <article className="reward-admin-row" key={reward.id}>
                    <div><strong>{reward.icon} {reward.name}</strong><p>{reward.category} · {reward.cost} stars{reward.archived ? ' · Archived' : ''}</p></div>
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
                  {data.children.map((entry) => <p key={entry.id}>{entry.avatar} {entry.name} · {entry.wallet.available} available · {entry.wallet.reserved} reserved</p>)}
                  <label>Child<select value={child?.id || ''} onChange={(event) => setSelected(event.target.value)}>{data.children.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</select></label>
                  {child && !child.wallet.initialized && <form key={child.id} className="reward-admin-fields" onSubmit={(event) => void opening(event)}>
                    <label>Opening balance<select name="mode"><option value="zero">Start with zero stars</option><option value="import">Import verified historical stars</option><option value="custom">Set a custom opening balance</option></select></label>
                    <label>Custom amount<input name="amount" type="number" min="0" max="1000000" defaultValue="0" /></label>
                    <div className="reward-admin-actions"><button type="button" onClick={() => void reviewOpening(child.id)}>Review earnings and payouts</button><button type="submit">Set up wallet</button></div>
                    {preview?.id === child.id && (
                      <div className="reward-notice">
                        <div><p>{preview.details.knownEarned} verified stars earned · {preview.details.paidStars} verified stars paid</p>
                          <p>{preview.details.ambiguous} check-offs and {preview.details.ambiguousPayouts} payouts have no reliable star amount. Older monetary or unmarked records are excluded.</p>
                          {preview.details.payouts.map((payout, index) => <p key={index}>{payout.paid_at ? new Date(payout.paid_at).toLocaleDateString() : 'Date unknown'} · {payout.reward_unit === 'stars' ? `${payout.amount_stars} stars` : `${payout.amount_cents ?? 0} legacy cents`}</p>)}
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
                      if (window.confirm(`Adjust ${child.name}’s wallet by ${amount} stars? Resulting available balance: ${resulting}.`)) {
                        void run('adjust', { childId: child.id, amount, reason: fields.get('reason'), bonus: fields.has('bonus') });
                      }
                    }}>
                      <label>Star adjustment<input name="amount" type="number" min="-1000000" max="1000000" required /></label>
                      <label>Reason<input name="reason" maxLength={240} required /></label>
                      <label><input type="checkbox" name="bonus" /> Record as bonus stars</label>
                      <button>Review adjustment</button>
                    </form>
                    <h3>Wallet history</h3>
                    {child.transactions.slice().reverse().map((entry) => <p key={entry.id}>{entry.reason || entry.type} · {entry.amount} stars · {new Date(entry.timestamp).toLocaleString()}</p>)}
                  </>}
                </>
              )}
              {tab === 'settings' && (
                <form className="reward-admin-fields" onSubmit={(event) => {
                  event.preventDefault();
                  const fields = new FormData(event.currentTarget);
                  void run('configure', { enabled: fields.has('enabled'), hideUnaffordable: fields.has('hide'), notifications: fields.has('notifications'),
                    parentTimeoutMinutes: Number(fields.get('timeout')), timeZone: fields.get('timezone') });
                }}>
                  <label><input type="checkbox" name="enabled" defaultChecked={data.enabled} /> Enable Reward Shop</label>
                  {!starsConfigured && <p>Choose ⭐ under Chore Rewards for new check-offs to earn stars.</p>}
                  <label><input type="checkbox" name="hide" defaultChecked={data.hideUnaffordable} /> Hide rewards children cannot afford</label>
                  <label><input type="checkbox" name="notifications" defaultChecked={data.notifications} /> Send Reward Shop events to Home Assistant</label>
                  <label>Parent Mode inactivity in minutes<input name="timeout" type="number" min="1" max="60" defaultValue={data.parentTimeoutMinutes} required /></label>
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
