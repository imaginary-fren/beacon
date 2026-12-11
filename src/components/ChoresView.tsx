import { useMemo, useState } from 'react';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { Chore, FamilyMember, ROUTINE_PERIODS, Routine, STAR_CURRENCY, UNCREDITED_MEMBER_ID, formatChoreValue, groupChoresByPeriod } from '../types/family';
import { choreEarnings, chorePayoutRange } from '../api/chore-earnings';
import { ChoreCard } from './ChoreCard';
import { StreakBadge } from './StreakBadge';
import { useChores } from '../hooks/useChores';
import { useFamily } from '../hooks/useFamily';
import { useSettings } from '../hooks/useSettings';
import { useTranslation } from '../i18n';
import { completionCheckedByGuest, guestCompletionBy } from '../display/guest-mode';
import { RewardEntry } from './rewards/RewardEntry';
import { useRewardSession } from './rewards/RewardSession';

const CHORE_ICONS = ['🧹', '🍽️', '🐕', '🛏️', '📚', '🗑️', '👕', '🧺', '🪥', '🚿', '🧼', '💪'];
const PERIOD_ICONS = { morning: '☀️', afternoon: '🌤️', evening: '🌙' };

const EMPTY_CHORE_FORM = {
  name: '',
  value_cents: 100,
  frequency: 'daily' as Chore['frequency'],
  time_of_day: 'morning' as Routine['time_of_day'],
  assigned_to: [] as string[],
  icon: '🧹',
};

interface UnassignedChoreCardProps {
  chore: Chore;
  members: FamilyMember[];
  onClaim: (choreId: string, memberId: string) => void;
  onComplete: (choreId: string, memberId: string) => void;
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
            if (!allowClaim) {
              onComplete(chore.id, UNCREDITED_MEMBER_ID);
              return;
            }
            setPickerAction('complete');
            setShowMemberPicker(true);
          }}
        >
          {t('chores.complete')}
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

export function ChoresView({ guestActive = false }: { guestActive?: boolean }) {
  const { t } = useTranslation();
  const { members } = useFamily();
  const { settings } = useSettings();
  const { access } = useRewardSession();
  const canManage = !guestActive && (!access.managed || access.actor?.role === 'parent');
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
  const [editingChoreId, setEditingChoreId] = useState<string | null>(null);
  const [newChore, setNewChore] = useState({ ...EMPTY_CHORE_FORM });

  const isEditing = editingChoreId !== null;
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
    setEditingChoreId(null);
    setShowForm(true);
  };

  const handleStartEdit = (chore: Chore) => {
    setNewChore({
      name: chore.name,
      value_cents: chore.value_cents,
      frequency: chore.frequency,
      time_of_day: chore.time_of_day ?? 'morning',
      assigned_to: [...chore.assigned_to],
      icon: chore.icon || '🧹',
    });
    setEditingChoreId(chore.id);
    setShowForm(true);
  };

  const handleCloseForm = () => {
    setShowForm(false);
    setEditingChoreId(null);
    setNewChore({ ...EMPTY_CHORE_FORM });
  };

  const handleSaveChore = () => {
    const name = newChore.name.trim();
    if (!name) return;

    const chore = { ...newChore, name };
    if (isEditing) {
      updateChore(editingChoreId, chore);
    } else {
      addChore(chore);
    }

    handleCloseForm();
  };

  const handleDeleteChore = (id: string) => {
    removeChore(id);
    if (editingChoreId === id) {
      handleCloseForm();
    }
  };

  const toggleAssigned = (memberId: string) => {
    setNewChore((prev) => ({
      ...prev,
      assigned_to: prev.assigned_to.includes(memberId)
        ? prev.assigned_to.filter((id) => id !== memberId)
        : [...prev.assigned_to, memberId],
    }));
  };

  const memberChoreGroups = members.filter((member) => access.actor?.role !== 'child' || access.actor.id === member.id).map((member) => ({
    member,
    routines: groupChoresByPeriod(getChoresForMember(member.id)),
    progress: getMemberProgress(member.id),
    streak: getStreakForMember(member.id),
    balance: formatChoreValue(earnings.get(member.id) ?? 0, settings.currencySymbol)
      || (starRewards ? `0 ${STAR_CURRENCY}` : `${settings.currencySymbol}0.00`),
  }));

  const unassignedChores = access.managed && !canManage ? [] : chores.filter((c) => c.assigned_to.length === 0);

  const runCheckOff = (operation: Promise<unknown>) => {
    setActionError('');
    void operation.catch((error) => setActionError(error instanceof Error ? error.message : 'Could not save that chore.'));
  };

  const handleClaimChore = (choreId: string, memberId: string) => {
    const chore = chores.find((c) => c.id === choreId);
    if (!chore) return;
    updateChore(choreId, {
      assigned_to: [...chore.assigned_to, memberId],
    });
  };

  const handleCompleteUnassigned = (choreId: string, memberId: string) => {
    runCheckOff(completeChore(choreId, memberId, guestCompletionBy(guestActive)));
  };
  const checkedByGuest = (choreId: string, memberId: string) => completionsToday.some(
    (completion) => completion.chore_id === choreId
      && completion.member_id === memberId
      && completionCheckedByGuest(completion),
  );

  return (
    <div className="chores-view">
      <header className="chores-view-header">
        <h1 className="chores-view-title">{t('chores.title')}</h1>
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
      {actionError && <p role="alert" className="reward-error">{actionError}</p>}

      {members.length === 0 ? (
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
                    onDelete={guestActive ? undefined : () => handleDeleteChore(chore.id)}
                    allowClaim={!guestActive}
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
          {memberChoreGroups.map(({ member, routines, progress, streak, balance }) => (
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
                  <h2>{member.name}</h2>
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
                {progress.total === 0 ? (
                  <div className="chores-member-empty">{t('chores.noChoresAssigned')}</div>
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
                              isCompleted={isChoreCompletedToday(chore.id, member.id)}
                              onComplete={() => runCheckOff(completeChore(chore.id, member.id, guestCompletionBy(guestActive)))}
                              onUncomplete={() => runCheckOff(uncompleteChore(chore.id, member.id))}
                              onEdit={canManage ? () => handleStartEdit(chore) : undefined}
                              onDelete={canManage ? () => handleDeleteChore(chore.id) : undefined}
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
        </>
      )}

      {showForm && (
        <div className="modal-overlay" onClick={handleCloseForm}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 className="modal-title">{isEditing ? t('chores.editChore') : t('chores.newChore')}</h2>
              <button type="button" className="modal-close" onClick={handleCloseForm}>
                {'\u00D7'}
              </button>
            </div>

            <div className="modal-body chores-add-form">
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
            </div>

            <div className="modal-footer">
              {isEditing && (
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() => handleDeleteChore(editingChoreId)}
                >
                  {t('common.delete')}
                </button>
              )}
              <div className="modal-footer-right">
                <button type="button" className="btn btn--secondary" onClick={handleCloseForm}>
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={handleSaveChore}
                  disabled={!newChore.name.trim()}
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
