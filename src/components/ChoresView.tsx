import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { Chore, FamilyMember, ROUTINE_PERIODS, Routine, STAR_CURRENCY, UNCREDITED_MEMBER_ID, formatChoreValue, groupChoresByPeriod } from '../types/family';
import { choreEarnings, chorePayoutRange } from '../api/chore-earnings';
import { CatalogueCards, CatalogueFields, ChoreCatalogue, useCatalogueActions } from './ChoreCatalogue';
import { ChoreCard } from './ChoreCard';
import { StreakBadge } from './StreakBadge';
import { useChores } from '../hooks/useChores';
import { useFamily } from '../hooks/useFamily';
import { useSettings } from '../hooks/useSettings';
import { useTranslation } from '../i18n';
import { completionCheckedByGuest, guestCompletionBy } from '../display/guest-mode';
import { RewardEntry } from './rewards/RewardEntry';
import { useRewardSession } from './rewards/RewardSession';
import { ProfileUnlock } from './rewards/ProfileUnlock';

const CHORE_ICONS = ['🧹', '🍽️', '🐕', '🛏️', '📚', '🗑️', '👕', '🧺', '🪥', '🚿', '🧼', '💪'];
const PERIOD_ICONS = { morning: '☀️', afternoon: '🌤️', evening: '🌙' };

const EMPTY_CHORE_FORM: Omit<Chore, 'id'> = {
  name: '',
  value_cents: 100,
  frequency: 'daily' as Chore['frequency'],
  max_completions: 1,
  time_of_day: 'morning' as Routine['time_of_day'],
  assigned_to: [] as string[],
  icon: '🧹',
};

interface UnassignedChoreCardProps {
  chore: Chore;
  members: FamilyMember[];
  onClaim: (choreId: string, memberId: string) => void;
  onComplete: (choreId: string, memberId: string) => void;
  onUndoGuest?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  allowClaim?: boolean;
  /** Guest check-off of this open chore, stored with no family member. */
  checkedOffByGuest?: boolean;
  currencySymbol?: string;
}

function UnassignedChoreCard({
  chore,
  members,
  onClaim,
  onComplete,
  onUndoGuest,
  onEdit,
  onDelete,
  allowClaim = true,
  checkedOffByGuest = false,
  currencySymbol = '$',
}: UnassignedChoreCardProps) {
  const { t } = useTranslation();
  const [showMemberPicker, setShowMemberPicker] = useState(false);
  const [pickerAction, setPickerAction] = useState<'claim' | 'complete'>('claim');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleMemberSelect = (memberId: string) => {
    if (pickerAction === 'claim') {
      onClaim(chore.id, memberId);
    } else {
      onComplete(chore.id, memberId);
    }
    setShowMemberPicker(false);
  };

  const handleDeleteClick = () => {
    if (confirmDelete) {
      onDelete?.();
      setConfirmDelete(false);
    } else {
      setConfirmDelete(true);
      setTimeout(() => setConfirmDelete(false), 3000);
    }
  };

  const value = formatChoreValue(chore.value_cents, currencySymbol);

  return (
    <div className="unassigned-chore-card">
      <div className="chore-card-body">
        <span className="chore-card-name">
          {chore.icon && <span className="chore-card-icon">{chore.icon}</span>}
          <span className="chore-card-title">{chore.name}</span>
        </span>
        {value && <span className="chore-card-value">{value}</span>}
        {checkedOffByGuest && (
          <span className="guest-checked-label">{t('chores.checkedOffByGuest')}</span>
        )}
      </div>

      <div className="chore-card-actions">
        {allowClaim && (
        <button
          type="button"
          className="btn btn--sm btn--secondary"
          onClick={() => {
            setPickerAction('claim');
            setShowMemberPicker(true);
          }}
        >
          {t('chores.claim')}
        </button>
        )}
        <button
          type="button"
          className="btn btn--sm btn--primary"
          onClick={() => {
            if (checkedOffByGuest && onUndoGuest) {
              onUndoGuest();
              return;
            }
            if (!allowClaim) {
              onComplete(chore.id, UNCREDITED_MEMBER_ID);
              return;
            }
            setPickerAction('complete');
            setShowMemberPicker(true);
          }}
        >
          {checkedOffByGuest && onUndoGuest ? 'Undo check-off' : t('chores.complete')}
        </button>
        {onEdit && (
        <button
          type="button"
          className="chore-card-action-btn"
          onClick={onEdit}
          aria-label={t('chores.editChoreAria', { name: chore.name })}
        >
          <Pencil size={15} />
        </button>
        )}
        {onDelete && (
        <button
          type="button"
          className="chore-card-action-btn chore-card-action-btn--danger"
          onClick={handleDeleteClick}
          aria-label={t('chores.deleteChoreAria', { name: chore.name })}
        >
          {confirmDelete ? (
            <span className="chore-card-action-confirm">{t('common.sure')}</span>
          ) : (
            <Trash2 size={15} />
          )}
        </button>
        )}
      </div>

      {showMemberPicker && (
        <div className="modal-overlay" onClick={() => setShowMemberPicker(false)}>
          <div className="modal modal--sm" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">
                {pickerAction === 'claim' ? t('chores.whoClaims') : t('chores.whoCompleted')}
              </h2>
              <button
                type="button"
                className="modal-close"
                onClick={() => setShowMemberPicker(false)}
              >
                {'\u00D7'}
              </button>
            </div>
            <div className="modal-body">
              <div className="chores-assign-grid">
                {members.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="chores-assign-btn"
                    onClick={() => handleMemberSelect(m.id)}
                    style={{ borderColor: m.color, backgroundColor: m.color + '15' }}
                  >
                    <span>{m.avatar}</span>
                    <span>{m.name}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ChoresView({ guestActive = false, onOpenAdventure, onOpenParentMode }: {
  guestActive?: boolean;
  onOpenAdventure?: (memberId: string) => void;
  onOpenParentMode?: () => void;
}) {
  const { t } = useTranslation();
  const { members } = useFamily();
  const { settings } = useSettings();
  const { access, supported, refresh: refreshAccess } = useRewardSession();
  const [showCatalogue, setShowCatalogue] = useState(false);
  const catalogueActions = useCatalogueActions();
  const canManage = !guestActive && (!access.managed || access.actor?.role === 'parent');
  const canOpenParentMode = !guestActive && supported && Boolean(onOpenParentMode);
  const [parentId, setParentId] = useState<string>();
  const selectedParent = canOpenParentMode ? members.find((member) => member.id === parentId && member.role === 'parent') : undefined;
  const unlockDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = unlockDialog.current;
    if (dialog && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.open = true;
    }
  }, [selectedParent]);
  const [actionError, setActionError] = useState('');
  const {
    chores,
    completions,
    loaded,
    addChore,
    updateChore,
    removeChore,
    completionsToday,
    completeChore,
    uncompleteChore,
    isChoreCompletedToday,
    getStreakForMember,
    getChoresForMember,
    getMemberProgress,
  } = useChores();

  const [showForm, setShowForm] = useState(false);
  const [editingChore, setEditingChore] = useState<Chore | null>(null);
  const [formError, setFormError] = useState('');
  const [savingChore, setSavingChore] = useState(false);
  const saving = useRef(false);
  const [newChore, setNewChore] = useState({ ...EMPTY_CHORE_FORM });

  const isEditing = editingChore !== null;
  const [payoutStart, payoutEnd] = chorePayoutRange(new Date(), settings.payoutSchedule);
  const earnings = useMemo(() => new Map(
    choreEarnings(chores, completions, payoutStart, payoutEnd).map(({ member_id, total_cents }) => [member_id, total_cents]),
  ), [chores, completions, payoutStart, payoutEnd]);
  const starRewards = settings.currencySymbol === STAR_CURRENCY;

  const openAddForm = (presetMemberId?: string) => {
    setNewChore({
      ...EMPTY_CHORE_FORM,
      assigned_to: presetMemberId ? [presetMemberId] : [],
    });
    setEditingChore(null);
    setFormError('');
    setShowForm(true);
  };

  const handleStartEdit = (chore: Chore) => {
    setNewChore({
      name: chore.name,
      description: chore.description,
      catalogue: chore.catalogue,
      weekday: chore.weekday,
      due_date: chore.due_date,
      value_cents: chore.value_cents,
      frequency: chore.frequency,
      max_completions: chore.max_completions || 1,
      time_of_day: chore.time_of_day ?? 'morning',
      assigned_to: [...chore.assigned_to],
      icon: chore.icon || '🧹',
    });
    setEditingChore(chore);
    setFormError('');
    setShowForm(true);
  };

  const handleCloseForm = () => {
    setShowForm(false);
    setEditingChore(null);
    setNewChore({ ...EMPTY_CHORE_FORM });
  };

  async function saveForm(operation: () => Promise<void>) {
    if (saving.current) return;
    saving.current = true;
    setSavingChore(true);
    setFormError('');
    try {
      await operation();
      if (access.managed) await refreshAccess();
      handleCloseForm();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Could not save that chore.');
    } finally {
      saving.current = false;
      setSavingChore(false);
    }
  }

  const handleSaveChore = () => {
    const name = newChore.name.trim();
    if (!name) return;

    const chore = { ...newChore, name };
    if (chore.weekday != null && (chore.frequency !== 'weekly' || chore.max_completions !== 1)) chore.weekday = null;
    if (chore.due_date && chore.frequency !== 'once') chore.due_date = '';
    void saveForm(() => editingChore ? updateChore(editingChore.id, chore, editingChore) : addChore(chore));
  };

  const handleDeleteChore = (chore: Chore) => {
    if (editingChore?.id === chore.id) void saveForm(() => removeChore(chore.id, chore));
    else runCheckOff(removeChore(chore.id, chore));
  };

  const toggleAssigned = (memberId: string) => {
    setNewChore((prev) => ({
      ...prev,
      assigned_to: prev.assigned_to.includes(memberId)
        ? prev.assigned_to.filter((id) => id !== memberId)
        : [...prev.assigned_to, memberId],
    }));
  };

  // Older servers only supply profile-scoped rows.
  const board = guestActive ? [] : access.sharedChoreBoard ?? access.choreBoard ?? (access.choreCatalogue ?? [])
    .filter((row) => row.status === 'claimed' && row.memberId === access.actor?.id);
  const childOnly = !access.sharedChoreBoard && access.actor?.role === 'child';
  const memberChoreGroups = members.filter((member) => !childOnly || access.actor?.id === member.id).map((member) => {
    const claims = board.filter((row) => row.memberId === member.id);
    const assigned = getMemberProgress(member.id);
    return {
      member,
      routines: groupChoresByPeriod(getChoresForMember(member.id)),
      progress: {
        total: assigned.total + claims.length,
        completed: assigned.completed + claims.filter((row) => row.status === 'completed').length,
      },
      claims,
      streak: getStreakForMember(member.id),
      balance: formatChoreValue(earnings.get(member.id) ?? 0, settings.currencySymbol)
        || (starRewards ? `0 ${STAR_CURRENCY}` : `${settings.currencySymbol}0.00`),
    };
  });

  const unassignedChores = access.managed && !canManage && !guestActive ? [] : chores.filter((c) => !c.catalogue && c.assigned_to.length === 0);
  const completedScheduledChores = canManage ? chores.filter((chore) => !chore.catalogue && chore.weekday == null && !chore.due_date && chore.frequency !== 'daily'
    && chore.assigned_to.some((id) => !getChoresForMember(id).some((due) => due.id === chore.id))) : [];

  const catalogueProps = { chores, members, currency: access.currencySymbol ?? settings.currencySymbol, actions: catalogueActions };
  const catalogueOpen = supported && !guestActive && showCatalogue;

  const runCheckOff = (operation: Promise<unknown>) => {
    setActionError('');
    void operation.catch((error) => setActionError(error instanceof Error ? error.message : 'Could not save that chore.'));
  };

  const handleClaimChore = (choreId: string, memberId: string) => {
    const chore = chores.find((c) => c.id === choreId);
    if (!chore) return;
    runCheckOff(updateChore(choreId, {
      assigned_to: [...chore.assigned_to, memberId],
    }, chore));
  };

  const handleCompleteUnassigned = (choreId: string, memberId: string) => {
    runCheckOff(completeChore(choreId, memberId, guestCompletionBy(guestActive)));
  };
  const checkedByGuest = (choreId: string, memberId: string) => completionsToday.some(
    (completion) => completion.chore_id === choreId
      && completion.member_id === memberId
      && completionCheckedByGuest(completion),
  );

  function profileName(member: FamilyMember) {
    const adventure = !guestActive && member.role === 'child' && onOpenAdventure;
    const parent = canOpenParentMode && member.role === 'parent';
    if (!adventure && !parent) return member.name;
    return (
      <button
        type="button"
        className="chores-profile-link"
        aria-haspopup={parent ? 'dialog' : undefined}
        aria-label={t(parent ? 'chores.openParentMode' : 'chores.openAdventure', { name: member.name })}
        onClick={() => adventure ? adventure(member.id) : setParentId(member.id)}
      >
        {member.name}
      </button>
    );
  }

  return (
    <div className="chores-view">
      <header className="chores-view-header">
        <h1 className="chores-view-title">{t('chores.title')}</h1>
        {supported && !guestActive && members.length > 0 && (
          <button type="button" className="btn btn--secondary" onClick={() => setShowCatalogue(!showCatalogue)}>
            {catalogueOpen ? 'Back to chores' : 'Chore Catalogue'}
          </button>
        )}
        {!guestActive && <RewardEntry members={members} />}
        {members.length > 0 && canManage && (
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => openAddForm()}
          >
            <Plus size={16} strokeWidth={2} />
            {t('chores.addChore')}
          </button>
        )}
      </header>
      {!catalogueOpen && canOpenParentMode && childOnly && (
        <div className="chores-parent-shortcuts">
          {members.filter((member) => member.role === 'parent').map((member) => <span key={member.id}>{profileName(member)}</span>)}
        </div>
      )}
      {actionError && <p role="alert" className="reward-error">{actionError}</p>}

      {!guestActive && catalogueActions.feedback}
      {catalogueOpen ? <ChoreCatalogue {...catalogueProps} edit={handleStartEdit} /> : members.length === 0 ? (
        <div className="chores-empty">
          {t('chores.addMembersFirst')}
        </div>
      ) : (
        <>
          {unassignedChores.length > 0 && (
            <section className="chores-unassigned-section">
              <h2 className="chores-section-title">{t('chores.openChores')}</h2>
              <div className="chores-unassigned-list">
                {unassignedChores.map((chore) => (
                  <UnassignedChoreCard
                    key={chore.id}
                    chore={chore}
                    members={members}
                    onClaim={handleClaimChore}
                    onComplete={handleCompleteUnassigned}
                    onEdit={guestActive ? undefined : () => handleStartEdit(chore)}
                    onDelete={guestActive ? undefined : () => handleDeleteChore(chore)}
                    allowClaim={!guestActive}
                    onUndoGuest={guestActive ? () => runCheckOff(uncompleteChore(chore.id, UNCREDITED_MEMBER_ID, 'guest')) : undefined}
                    checkedOffByGuest={completionsToday.some(
                      (completion) => completion.chore_id === chore.id
                        && completion.member_id === UNCREDITED_MEMBER_ID
                        && completionCheckedByGuest(completion),
                    )}
                    currencySymbol={settings.currencySymbol}
                  />
                ))}
              </div>
            </section>
          )}

          <div
            className="chores-family-grid"
            style={{ '--member-count': memberChoreGroups.length } as React.CSSProperties}
          >
          {memberChoreGroups.map(({ member, routines, progress, streak, balance, claims }) => (
            <section key={member.id} className="chores-member-col" aria-label={member.name}>
              <header className="chores-member-header">
                <span
                  className="dash-member-avatar"
                  aria-hidden="true"
                  style={{ backgroundColor: member.color + '22', borderColor: member.color }}
                >
                  {member.avatar}
                </span>
                <div className="chores-member-identity">
                  <h2>{profileName(member)}</h2>
                  <StreakBadge streak={streak} size="sm" />
                </div>
                <div className="chores-member-rewards">
                  <strong>{loaded ? balance : '…'}</strong>
                  <span>{t(starRewards ? 'adventure.starsEarned' : 'adventure.rewardsEarned')}</span>
                  <span>{t(settings.payoutSchedule === 'monthly' ? 'leaderboard.thisMonth' : 'leaderboard.thisWeek')}</span>
                </div>
              </header>

              {progress.total > 0 && (
                <div className="chores-progress">
                  <div className="chores-progress-label">
                    <span>{t('adventure.dailyProgress')}</span>
                    <span className="chores-progress-text">{progress.completed} / {progress.total}</span>
                  </div>
                  <div
                    className="chores-progress-bar"
                    role="progressbar"
                    aria-label={t('adventure.dailyProgress')}
                    aria-valuenow={progress.completed}
                    aria-valuemax={progress.total}
                    aria-valuetext={t('adventure.progressCount', { done: progress.completed, total: progress.total })}
                  >
                    <div
                      className="chores-progress-fill"
                      style={{
                        width: `${(progress.completed / progress.total) * 100}%`,
                        backgroundColor: member.color,
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="chores-member-col-list">
                {claims.length > 0 && <section className="chores-period" aria-label="Catalogue">
                  <h3 className="chores-period-title">Catalogue</h3>
                  <CatalogueCards {...catalogueProps} rows={claims} />
                </section>}
                {progress.total === claims.length ? (
                  claims.length === 0 && <div className="chores-member-empty">{t('chores.noChoresAssigned')}</div>
                ) : ROUTINE_PERIODS.map((period) => {
                  const label = t(`settings.family.${period}`);
                  return (
                    <section className="chores-period" key={period} aria-label={label}>
                      <h3 className="chores-period-title">
                        <span aria-hidden="true">{PERIOD_ICONS[period]}</span>
                        {label}
                      </h3>
                      {routines[period].length === 0 ? (
                        <p className="chores-member-empty">{t('chores.noChoresAssigned')}</p>
                      ) : (
                        <div className="chores-list">
                          {routines[period].map((chore) => (
                            <ChoreCard
                              key={chore.id}
                              chore={chore}
                              readOnly={!guestActive && !canManage && access.actor?.id !== member.id}
                              isCompleted={isChoreCompletedToday(chore.id, member.id)}
                              onComplete={() => runCheckOff(completeChore(chore.id, member.id, guestCompletionBy(guestActive)))}
                              onUncomplete={() => runCheckOff(uncompleteChore(chore.id, member.id, guestCompletionBy(guestActive)))}
                              onEdit={canManage ? () => handleStartEdit(chore) : undefined}
                              onDelete={canManage ? () => handleDeleteChore(chore) : undefined}
                              checkedOffByGuest={checkedByGuest(chore.id, member.id)}
                              currencySymbol={settings.currencySymbol}
                            />
                          ))}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>

              {canManage && (
              <button
                type="button"
                className="chores-member-add-btn"
                onClick={() => openAddForm(member.id)}
              >
                <Plus size={14} strokeWidth={2} />
                {t('chores.addChoreFor', { name: member.name })}
              </button>
              )}
            </section>
          ))}
        </div>
        {completedScheduledChores.length > 0 && (
          <details className="chores-unassigned-section">
            <summary>Completed scheduled chores</summary>
            <ul>
              {completedScheduledChores.map((chore) => (
                <li key={chore.id}>
                  <button type="button" className="btn btn--secondary" onClick={() => handleStartEdit(chore)}>{chore.name}</button>
                </li>
              ))}
            </ul>
          </details>
        )}
        </>
      )}

      {selectedParent && (
        <dialog
          className="reward-dialog chores-parent-unlock"
          aria-label={t('chores.openParentMode', { name: selectedParent.name })}
          ref={unlockDialog}
          onCancel={(event) => {
            event.preventDefault();
            if (!event.currentTarget.querySelector('[aria-busy="true"]')) setParentId(undefined);
          }}
        >
          <ProfileUnlock
            members={[selectedParent]}
            memberId={selectedParent.id}
            role="parent"
            fixedProfile
            onClose={() => setParentId(undefined)}
            onUnlocked={() => {
              setParentId(undefined);
              onOpenParentMode?.();
            }}
          />
        </dialog>
      )}

      {showForm && (
        <div className="modal-overlay" onClick={() => { if (!saving.current) handleCloseForm(); }}>
          <div className="modal" aria-busy={savingChore} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">{isEditing ? t('chores.editChore') : t('chores.newChore')}</h2>
              <button type="button" className="modal-close" onClick={handleCloseForm} disabled={savingChore}>
                {'\u00D7'}
              </button>
            </div>

            <div className="modal-body chores-add-form">
              {formError && <p role="alert" className="reward-error">{formError}</p>}
              {/* Icon picker */}
              <div className="form-field">
                <label className="form-label">{t('chores.icon')}</label>
                <div className="fm-avatar-grid">
                  {CHORE_ICONS.map((icon) => (
                    <button
                      key={icon}
                      type="button"
                      className={`fm-avatar-option ${newChore.icon === icon ? 'fm-avatar-option--selected' : ''}`}
                      onClick={() => setNewChore((f) => ({ ...f, icon }))}
                    >
                      {icon}
                    </button>
                  ))}
                </div>
              </div>

              {newChore.frequency === 'weekly' && (
                <label className="form-field">
                  <span className="form-label">Check-offs per week</span>
                  <input className="form-input" type="number" min={1} max={7} step={1}
                    value={newChore.max_completions}
                    onChange={(event) => setNewChore((form) => ({ ...form, max_completions: Math.max(1, Math.min(7, Math.trunc(Number(event.target.value)))) }))} />
                </label>
              )}

              <div className="form-field">
                <label className="form-label">{t('chores.name')}</label>
                <input
                  type="text"
                  className="form-input"
                  value={newChore.name}
                  onChange={(e) => setNewChore((f) => ({ ...f, name: e.target.value }))}
                  placeholder={t('chores.namePlaceholder')}
                  autoFocus
                />
              </div>

              <div className="form-field">
                <label className="form-label">{t('chores.value')}</label>
                <div className="chores-value-input">
                  <span className="chores-value-prefix">
                    {settings.currencySymbol === STAR_CURRENCY ? STAR_CURRENCY : '$'}
                  </span>
                  <input
                    type="number"
                    className="form-input"
                    value={
                      settings.currencySymbol === STAR_CURRENCY
                        ? Math.round(newChore.value_cents / 100).toString()
                        : (newChore.value_cents / 100).toFixed(2)
                    }
                    onChange={(e) =>
                      setNewChore((f) => ({
                        ...f,
                        value_cents:
                          settings.currencySymbol === STAR_CURRENCY
                            ? Math.round(parseFloat(e.target.value || '0')) * 100
                            : Math.round(parseFloat(e.target.value || '0') * 100),
                      }))
                    }
                    step={settings.currencySymbol === STAR_CURRENCY ? '1' : '0.25'}
                    min="0"
                  />
                </div>
              </div>

              <div className="form-field">
                <label className="form-label">{t('chores.frequency')}</label>
                <select
                  className="form-select"
                  value={newChore.frequency}
                  onChange={(e) =>
                    setNewChore((f) => ({ ...f, frequency: e.target.value as Chore['frequency'] }))
                  }
                >
                  <option value="daily">{t('chores.daily')}</option>
                  <option value="weekly">{t('chores.weekly')}</option>
                  <option value="once">{t('chores.oneTime')}</option>
                </select>
              </div>

              <div className="form-field">
                <label className="form-label" htmlFor="chore-time-of-day">{t('settings.family.timeOfDayLabel')}</label>
                <select
                  id="chore-time-of-day"
                  className="form-select"
                  value={newChore.time_of_day}
                  onChange={(e) => setNewChore((f) => ({ ...f, time_of_day: e.target.value as Routine['time_of_day'] }))}
                >
                  {ROUTINE_PERIODS.map((period) => (
                    <option key={period} value={period}>{t(`settings.family.${period}`)}</option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label className="form-label">{t('chores.assignTo')}</label>
                <div className="chores-assign-grid">
                  {members.map((m: FamilyMember) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`chores-assign-btn ${newChore.assigned_to.includes(m.id) ? 'chores-assign-btn--active' : ''}`}
                      onClick={() => toggleAssigned(m.id)}
                      style={
                        newChore.assigned_to.includes(m.id)
                          ? { borderColor: m.color, backgroundColor: m.color + '15' }
                          : {}
                      }
                    >
                      <span>{m.avatar}</span>
                      <span>{m.name}</span>
                    </button>
                  ))}
                </div>
              </div>
              {access.managed && canManage && <CatalogueFields chore={newChore}
                change={(patch) => setNewChore((form) => ({ ...form, ...patch }))} />}
            </div>

            <div className="modal-footer">
              {isEditing && (
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() => handleDeleteChore(editingChore)}
                  disabled={savingChore}
                >
                  {t('common.delete')}
                </button>
              )}
              <div className="modal-footer-right">
                <button type="button" className="btn btn--secondary" onClick={handleCloseForm} disabled={savingChore}>
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={handleSaveChore}
                  disabled={savingChore || !newChore.name.trim()}
                >
                  {isEditing ? t('chores.saveChanges') : t('chores.addChore')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
