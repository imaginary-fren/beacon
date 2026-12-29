import { useEffect, useState } from 'react';
import { rewardApi, rewardOperation } from '../api/reward-shop';
import { STAR_CURRENCY, formatChoreValue, type Chore, type ChoreCatalogueSettings, type ChoreOffer, type FamilyMember } from '../types/family';
import { ProfileUnlock } from './rewards/ProfileUnlock';
import { useRewardSession } from './rewards/RewardSession';

const roles = { child: 'Child', adult: 'Adult', both: 'Child and Adult' };
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function CatalogueFields({ chore, change }: {
  chore: Omit<Chore, 'id'>;
  change: (patch: Partial<Omit<Chore, 'id'>>) => void;
}) {
  const config = chore.catalogue;
  const assigned = chore.assigned_to.length > 0;
  const update = (patch: Partial<ChoreCatalogueSettings>) => config && change({ catalogue: { ...config, ...patch } });
  const interval = (key: 'earlyDays' | 'repeatDays', label: string, days: string) => config && <>
    <label><input type="checkbox" checked={config[key] > 0}
      onChange={(e) => update({ [key]: e.target.checked ? 1 : 0 })} /> {label}</label>
    {config[key] > 0 && <label>{days}
      <input className="form-input" type="number" min={1} max={365} step={1} value={config[key]}
        onChange={(e) => update({ [key]: Math.min(365, Math.max(1, Math.trunc(Number(e.target.value)))) })} />
    </label>}
  </>;

  return <fieldset className="catalogue-fields">
    <legend>Chore Catalogue</legend>
    <label><input type="checkbox" checked={!!config} onChange={(e) => change({ catalogue: e.target.checked
      ? { eligibility: 'both', allowReassignment: false, earlyDays: assigned ? 1 : 0, repeatDays: 0 } : null })} />
      {' '}Show in catalogue</label>
    {assigned && chore.frequency === 'weekly' && (chore.max_completions ?? 1) === 1 && <label>Scheduled weekday
      <select className="form-select" value={chore.weekday ?? ''}
        onChange={(e) => change({ weekday: e.target.value === '' ? null : Number(e.target.value) })}>
        <option value="">Flexible (week starts Sunday)</option>
        {weekdays.map((day, index) => <option key={day} value={index}>{day}</option>)}
      </select>
    </label>}
    {assigned && chore.frequency === 'once' && <label>Scheduled date
      <input className="form-input" type="date" value={chore.due_date ?? ''} onChange={(e) => change({ due_date: e.target.value })} />
    </label>}
    {config && <>
      <label>Description
        <textarea className="form-input" maxLength={500} value={chore.description ?? ''}
          onChange={(e) => change({ description: e.target.value })} />
      </label>
      <label>Who can claim
        <select className="form-select" value={config.eligibility}
          onChange={(e) => update({ eligibility: e.target.value as ChoreCatalogueSettings['eligibility'] })}>
          {Object.entries(roles).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      {assigned ? <>
        {interval('earlyDays', 'Allow early completion', 'Maximum days early')}
        <label><input type="checkbox" checked={config.allowReassignment}
          onChange={(e) => update({ allowReassignment: e.target.checked })} /> Allow another eligible person to claim</label>
        {!config.earlyDays && <small>Assigned chores appear only when early completion is allowed.</small>}
        {config.earlyDays > 0 && chore.frequency === 'once' && !chore.due_date && <small>Choose a future date for early completion.</small>}
      </> : <>
        {interval('repeatDays', 'Make this chore repeatable', 'Minimum days between completions')}
        <small>Unassigned catalogue chores use this repeat interval instead of the assigned schedule.</small>
      </>}
    </>}
  </fieldset>;
}

type Action = 'claim' | 'release' | 'complete';
const confirmations = { claim: 'Claimed', release: 'Released', complete: 'Completed' };

export function useCatalogueActions(kidsMemberId?: string) {
  const { access, refresh } = useRewardSession();
  const memberId = kidsMemberId ?? access.actor?.id;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setNotice('');
    setError('');
  }, [memberId]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function run(action: () => Promise<unknown>, message: string) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await action();
      setNotice(message);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not save your change.');
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  return {
    memberId, busy,
    feedback: error ? <p role="alert" className="reward-error">{error}</p>
      : notice && <p className="catalogue-notice" role="status">{notice}</p>,
    act: (operation: Action, id: string, name: string) =>
      run(() => rewardOperation(kidsMemberId ? 'kids-chore-claim' : 'chore-claim', { operation, id, memberId }), confirmations[operation] + ' · ' + name),
    setup: () => run(() => rewardOperation('configure', { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      'Managed chores are ready. Edit a chore to add it to the catalogue.'),
  };
}

interface CatalogueProps {
  chores: Chore[];
  members: FamilyMember[];
  currency: string;
  actions: ReturnType<typeof useCatalogueActions>;
}

function frequencyLabel(chore: Chore, assigned: boolean) {
  if (!assigned) {
    const days = chore.catalogue?.repeatDays;
    if (!days) return 'Once';
    return days === 1 ? 'Daily' : 'Every ' + days + ' days';
  }
  if (chore.frequency === 'weekly' && (chore.max_completions ?? 1) > 1) return chore.max_completions + ' times weekly';
  return { weekly: 'Weekly', daily: 'Daily', once: 'Once' }[chore.frequency];
}

export function CatalogueCards({ chores, members, currency, actions, rows }: CatalogueProps & { rows: ChoreOffer[] }) {
  const nameOf = (id?: string) => members.find((member) => member.id === id)?.name;
  return <div className="catalogue-cards">
    {rows.map((row) => {
      const chore = chores.find((item) => item.id === row.choreId);
      if (!chore?.catalogue) return null;
      const mine = !!actions.memberId && row.memberId === actions.memberId;
      const schedule = frequencyLabel(chore, !!row.ownerId);
      const button = (action: Action, label: string) => <button type="button" disabled={actions.busy}
        className={'btn ' + (action === 'release' ? 'btn--secondary' : 'btn--primary')}
        onClick={() => void actions.act(action, row.id, chore.name)}>{label}</button>;
      return <article key={row.id} className="catalogue-card">
        <div className="catalogue-line">
          <strong>{chore.icon} {chore.name}</strong>
          <span className="chore-card-value">{formatChoreValue(chore.value_cents, currency) || (currency === STAR_CURRENCY ? '0 ⭐' : currency + '0.00')}</span>
        </div>
        {chore.description && <p>{chore.description}</p>}
        <small>{roles[chore.catalogue.eligibility]} · {schedule}</small>
        {row.scheduledFor && <small>Scheduled for {nameOf(row.ownerId)} · {row.scheduledFor}</small>}
        {row.availableOn && <small>Available again on {row.availableOn}</small>}
        <div className="catalogue-line">
          <strong>{row.status === 'available' ? 'Available' :
            (row.status === 'claimed' ? 'Claimed' : 'Completed') + ' by ' + (mine ? 'you' : nameOf(row.memberId) ?? 'a family member')}</strong>
          {row.status === 'available' && button('claim', 'Claim')}
          {row.status === 'claimed' && mine && <>{button('release', 'Release')}{button('complete', 'Complete')}</>}
        </div>
      </article>;
    })}
  </div>;
}

export function ChoreCatalogue(props: CatalogueProps & { edit: (chore: Chore) => void }) {
  const { access } = useRewardSession();
  const { members, actions } = props;
  return <section className="chore-catalogue" aria-label="Chore Catalogue">
    {!access.actor || (!access.managed && access.actor.role !== 'parent')
      ? <ProfileUnlock members={members} role={access.managed ? undefined : 'parent'} />
      : !access.managed ? <>
        <p>Set up managed chores for the whole household to use the catalogue. Existing completions and streaks will be kept.
          Settings and regular check-offs will require a profile PIN on all devices. The Reward Shop can stay closed.</p>
        <button type="button" className="btn btn--primary" disabled={actions.busy} onClick={actions.setup}>Set up managed chores</button>
      </> : <CatalogueBrowser {...props} offers={access.choreCatalogue ?? []}
        edit={access.actor.role === 'parent' ? props.edit : undefined} />}
  </section>;
}

export function KidsCatalogue({ memberId, ...props }: Omit<CatalogueProps, 'actions'> & { memberId: string }) {
  const { access } = useRewardSession();
  const actions = useCatalogueActions(memberId);
  const [offers, setOffers] = useState<ChoreOffer[]>();
  const [error, setError] = useState('');

  // Follow the session poll even when a daily reset changes offers without a write.
  useEffect(() => {
    let current = true;
    rewardApi<ChoreOffer[]>('kids-catalogue', { memberId }).then((rows) => {
      if (!current) return;
      setOffers(rows);
      setError('');
    }).catch((problem) => {
      if (current) setError(problem instanceof Error ? problem.message : 'Could not load chores.');
    });
    return () => { current = false; };
  }, [memberId, access]);

  return <section className="chore-catalogue" aria-label="Chore Catalogue">
    {actions.feedback}
    {error ? <p role="alert" className="reward-error">{error}</p>
      : offers ? <CatalogueBrowser {...props} actions={actions} offers={offers} />
      : <p role="status">Loading chores…</p>}
  </section>;
}

function CatalogueBrowser({ offers, edit, ...props }: CatalogueProps & { offers: ChoreOffer[]; edit?: (chore: Chore) => void }) {
  const [filter, setFilter] = useState('All');
  const rows = offers.filter((row) =>
    filter === 'All' || filter === (row.ownerId ? 'Upcoming' : 'Unassigned'));
  const { members, actions, chores } = props;

  return <>
    <div className="catalogue-line">
      <h2 className="chores-section-title">Chore Catalogue · {members.find((m) => m.id === actions.memberId)?.name}</h2>
      <div className="catalogue-line" role="group" aria-label="Filter chores">
        {['All', 'Upcoming', 'Unassigned'].map((option) => <button type="button" key={option}
          className={'btn ' + (filter === option ? 'btn--primary' : 'btn--secondary')}
          aria-pressed={filter === option} onClick={() => setFilter(option)}>{option}</button>)}
      </div>
    </div>
    {rows.some((row) => row.ownerId) && <p className="catalogue-hint">Finish early claims before the scheduled day. At reset, unfinished chores return to the original assignee.</p>}
    {!rows.length && <p>No matching chores for your profile.</p>}
    <CatalogueCards {...props} rows={rows} />
    {edit && <details>
      <summary>Manage catalogue and schedules</summary>
      <div className="catalogue-line">
        {chores.map((chore) => <button key={chore.id} type="button" className="btn btn--secondary"
          onClick={() => edit(chore)}>{chore.name} · {chore.catalogue ? 'Listed' : 'Hidden'}</button>)}
      </div>
    </details>}
  </>;
}
