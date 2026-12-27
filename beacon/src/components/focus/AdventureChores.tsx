import { useId, useMemo, useRef, useState } from 'react';
import { Check, Circle, ClipboardList, Hourglass, Moon, Star, Sun, Sunrise } from 'lucide-react';
import { choreEarnings, chorePayoutRange } from '../../api/chore-earnings';
import { hapticMedium, hapticSuccess } from '../../hooks/useHaptics';
import { useTranslation } from '../../i18n';
import { ROUTINE_PERIODS, STAR_CURRENCY, formatChoreValue, groupChoresByPeriod, type Chore, type ChoreCompletion } from '../../types/family';
import { getTimeOfDay } from './period';
import { StreakBadge } from '../StreakBadge';
import { formatRewardAmount } from '../../utils/reward-amount';
import type { ChoreOffer, Streak } from '../../types/family';

type Mission = Chore & { claim?: ChoreOffer };

// Today's assignment and one or more future slots can share a chore ID.
function missionKey({ id, claim }: Mission) {
  return claim ? 'claim:' + claim.id : 'assigned:' + id;
}

interface AdventureChoresProps {
  memberId: string;
  chores: Chore[];
  dueChores: Mission[];
  completions: ChoreCompletion[];
  completedIds: ReadonlySet<string>;
  loaded: boolean;
  now: Date;
  currencySymbol: string;
  payoutSchedule: 'weekly' | 'monthly';
  completionAnimations: boolean;
  completeOnly?: boolean;
  wallet?: { available: number; initialized: boolean };
  managedWallet: boolean;
  streak?: Streak;
  onToggle: (choreId: string, done: boolean, catalogueId?: string) => Promise<ChoreCompletion[] | null>;
}

const ROUTINE_ICONS = { morning: Sunrise, afternoon: Sun, evening: Moon };

export function AdventureChores({
  memberId,
  chores,
  dueChores,
  completions,
  completedIds,
  loaded,
  now,
  currencySymbol,
  payoutSchedule,
  completionAnimations,
  completeOnly = false,
  wallet,
  managedWallet,
  streak,
  onToggle,
}: AdventureChoresProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [animatedId, setAnimatedId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');
  const saving = useRef(false);

  const currentPeriod = getTimeOfDay(now);
  const monthly = payoutSchedule === 'monthly';
  const [start, end] = chorePayoutRange(now, payoutSchedule);
  const earned = useMemo(
    () => choreEarnings(chores, completions, start, end).find((entry) => entry.member_id === memberId)?.total_cents ?? 0,
    [chores, completions, start, end, memberId],
  );
  const missions = dueChores;
  const grouped = groupChoresByPeriod(missions);
  const isComplete = ({ id, claim }: Mission) => claim ? claim.status === 'completed' : completedIds.has(id);
  const doneCount = missions.filter(isComplete).length;
  const allDone = missions.length > 0 && doneCount === missions.length;
  const stars = currencySymbol === STAR_CURRENCY;
  const balance = formatChoreValue(earned, currencySymbol) || (stars ? `0 ${STAR_CURRENCY}` : `${currencySymbol}0.00`);

  const toggleMission = async (mission: Mission, done: boolean) => {
    if (saving.current || !loaded) return;
    saving.current = true;
    const key = missionKey(mission);
    setPendingId(key);
    setAnimatedId(null);
    setSaveError('');
    try {
      const updated = await onToggle(mission.id, done, mission.claim?.id);
      if (!updated) return;
      const isDone = updated.some((entry) => entry.chore_id === mission.id && entry.member_id === memberId
        && entry.catalogue_id === mission.claim?.id);
      if (isDone === done) {
        setSaveError(t('adventure.saveFailed'));
      } else if (isDone) {
        if (completionAnimations) setAnimatedId(key);
        if (doneCount + 1 === missions.length) hapticSuccess();
        else hapticMedium();
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : t('adventure.saveFailed'));
    } finally {
      saving.current = false;
      setPendingId(null);
    }
  };

  return (
    <section className="adventure" aria-labelledby={headingId}>
      <div className="adventure-summary">
        <div className="adventure-progress">
          <h1 id={headingId}>{t(completeOnly ? 'nav.chores' : 'adventure.title')}</h1>
          {streak && <StreakBadge streak={streak} size="sm" />}
          <div className="adventure-progress-label">
            <label htmlFor={`${headingId}-progress`}>{t('adventure.dailyProgress')}</label>
            <span aria-live="polite">
              {loaded ? t('adventure.progressCount', { done: doneCount, total: missions.length }) : '…'}
            </span>
          </div>
          <progress id={`${headingId}-progress`} value={doneCount} max={missions.length || 1} />
        </div>
        <div className="adventure-balance">
          <Star className="adventure-balance-icon" aria-hidden="true" />
          <div>
            {managedWallet ? (
              <>
                <div className="adventure-balance-label">Available balance</div>
                <strong aria-live="polite">{wallet?.initialized ? formatRewardAmount(wallet.available, currencySymbol) : '—'}</strong>
                {!wallet && <span>Unlock your profile to see your balance</span>}
                {wallet && !wallet.initialized && <span>Ask a parent to set up your wallet</span>}
              </>
            ) : (
              <>
                <div className="adventure-balance-label">{t(stars ? 'adventure.starsEarned' : 'adventure.rewardsEarned')}</div>
                <strong>{loaded ? balance : '…'}</strong>
                <span>{t(monthly ? 'leaderboard.thisMonth' : 'leaderboard.thisWeek')}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {saveError && <p className="adventure-notice adventure-notice--error" role="alert">{saveError}</p>}
      <div role="status">
        {!loaded && <p className="adventure-empty">{t('adventure.loading')}</p>}
        {loaded && allDone && <p className="adventure-notice">{t('adventure.allDone')}</p>}
      </div>
      <div className="adventure-routines">
        {ROUTINE_PERIODS.map((period) => {
          const PeriodIcon = ROUTINE_ICONS[period];
          const periodId = `${headingId}-${period}`;
          const periodMissions = grouped[period];
          return (
            <section
              key={period}
              aria-labelledby={periodId}
              className={`adventure-routine adventure-routine--${period}`}
            >
              <h2 id={periodId} aria-current={currentPeriod === period ? 'time' : undefined}>
                <PeriodIcon aria-hidden="true" />
                {t(`settings.family.${period}`)}
              </h2>
              {periodMissions.length === 0 ? (
                loaded && <p className="adventure-empty">{t('adventure.noMissions')}</p>
              ) : (
                <ul className="adventure-missions">
                  {periodMissions.map((chore, index) => {
                    const key = missionKey(chore);
                    const done = isComplete(chore);
                    const reward = formatChoreValue(chore.value_cents, currencySymbol)
                      || (chore.claim && stars ? `0 ${STAR_CURRENCY}` : '');
                    const rewardId = `${periodId}-reward-${index}`;
                    const animated = completionAnimations && done && animatedId === key;
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          className={`adventure-mission${animated ? ' adventure-mission--celebrate' : ''}`}
                          aria-label={chore.name}
                          aria-describedby={reward ? rewardId : undefined}
                          aria-pressed={done}
                          disabled={completeOnly && done}
                          aria-busy={pendingId === key || undefined}
                          aria-disabled={!loaded || pendingId !== null || undefined}
                          onClick={() => void toggleMission(chore, done)}
                        >
                          <span className="adventure-mission-icon" aria-hidden="true">
                            {chore.icon || <ClipboardList />}
                          </span>
                          <span className="adventure-mission-name">{chore.name}</span>
                          {reward && <span className="adventure-mission-reward" id={rewardId}>{reward}</span>}
                          <span className="adventure-mission-check" aria-hidden="true">
                            {completeOnly && pendingId === key ? <Hourglass /> : done ? <Check /> : <Circle />}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
