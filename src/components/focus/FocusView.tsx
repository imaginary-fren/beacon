import { useState, useEffect, useMemo, useRef, useCallback, CSSProperties } from 'react';
import { format } from 'date-fns';
import type { useChores } from '../../hooks/useChores';
import { useRoutines } from '../../hooks/useRoutines';
import { BeaconSettings } from '../../hooks/useSettings';
import { completionsForChoreDay } from '../../api/family';
import { choreDayKey } from '../../api/date-keys';
import type { FamilyMember } from '../../types/family';
import { useTranslation } from '../../i18n';
import { ScreenSaver } from '../ScreenSaver';
import { RoutineCard } from './RoutineCard';
import { FocusChores } from './FocusChores';
import { AdventureChores } from './AdventureChores';
import { RewardEntry } from '../rewards/RewardEntry';
import { ProfileUnlock } from '../rewards/ProfileUnlock';
import { dueChoresForMember } from '../../../lib/chore-occurrences.cjs';
import { RewardApiError } from '../../api/reward-shop';
import { useRewardSession } from '../rewards/RewardSession';
import { pickRoutine, getTimeOfDay } from './period';
import { HiddenCornerGesture, type HiddenCornerGestureHandle } from '../HiddenCornerGesture';
import { kioskHotCorner } from '../../display/hidden-gesture';
import { GuestBadge } from '../GuestBadge';

interface FocusViewProps {
  memberId: string;
  members: FamilyMember[];
  choresApi: ReturnType<typeof useChores>;
  settings: BeaconSettings;
  adventure?: boolean;
  completionAnimations?: boolean;
  onExit: () => void;
  onBackToDashboard?: () => void;
  guestActive?: boolean;
  onEnterGuest?: () => void;
  onExitGuest?: () => void;
}

const GREETINGS = {
  morning: 'Good morning',
  afternoon: 'Good afternoon',
  evening: 'Good evening',
} as const;

export function FocusView({
  memberId,
  members,
  choresApi,
  settings,
  adventure = false,
  completionAnimations = true,
  onExit,
  onBackToDashboard,
  guestActive = false,
  onEnterGuest,
  onExitGuest,
}: FocusViewProps) {
  const { t } = useTranslation();
  const routinesApi = useRoutines(memberId);

  const member = members.find((m) => m.id === memberId);

  const [now, setNow] = useState(new Date());
  const [choreError, setChoreError] = useState('');
  const [unlockMission, setUnlockMission] = useState(false);
  const pendingMission = useRef<{
    resume: () => void;
    cancel: () => void;
  } | null>(null);
  const { access } = useRewardSession();
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => () => pendingMission.current?.cancel(), []);

  // Periodic data refresh so a wall display picks up edits made elsewhere
  const { refresh: refreshRoutines } = routinesApi;
  const { refresh: refreshChores } = choresApi;
  useEffect(() => {
    const t = setInterval(() => {
      void refreshRoutines();
      void refreshChores();
    }, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, [refreshRoutines, refreshChores]);

  // Exit gesture: 5 taps on the clock within 3 seconds, or the hidden corner gesture.
  // Both go through the same PIN (or confirm, when no PIN is set) gate.
  const taps = useRef<number[]>([]);
  const exitGestureRef = useRef<HiddenCornerGestureHandle>(null);
  const handleClockTap = () => {
    const t = Date.now();
    taps.current = [...taps.current.filter((prev) => t - prev < 3000), t];
    if (taps.current.length >= 5) {
      taps.current = [];
      exitGestureRef.current?.request();
    }
  };
  const handleExitGranted = useCallback((granted: boolean) => {
    // Guest mode blocks leaving Kid Display. A family PIN leaves guest mode instead.
    if (granted && !guestActive) {
      if (access.managed && access.actor?.role !== 'parent') setChoreError('Unlock Parent Mode to leave Kid Display.');
      else onExit();
    }
  }, [guestActive, onExit, access.managed, access.actor?.role]);

  const choreDay = choreDayKey(now, choresApi.timeZone, choresApi.resetTime);
  const memberChores = useMemo(
    () => dueChoresForMember(choresApi.chores, memberId, choresApi.completions, choreDay, choresApi.timeZone, choresApi.resetTime),
    [choresApi.chores, choresApi.completions, memberId, choreDay, choresApi.timeZone, choresApi.resetTime],
  );
  const completedChoreIds = useMemo(() => {
    const completions = completionsForChoreDay(choresApi.completions, choreDay, choresApi.resetTime, choresApi.timeZone);
    return new Set(completions.filter((entry) => entry.member_id === memberId).map((entry) => entry.chore_id));
  }, [choresApi.completions, choresApi.resetTime, choresApi.timeZone, choreDay, memberId]);

  const pick = pickRoutine(routinesApi.routines, now);

  if (!member) {
    // Member deleted while display active: App-level guard exits on next render
    return null;
  }

  const currentRoutineTasks = pick && pick.isCurrent ? pick.routine.tasks : [];
  const routineDone = currentRoutineTasks.every((t) =>
    routinesApi.isTaskCompletedToday(pick!.routine.id, t.id, memberId)
  );
  const choresDone = memberChores.every((c) => completedChoreIds.has(c.id));
  const hadItems = currentRoutineTasks.length + memberChores.length > 0;
  const allDone = hadItems && routineDone && choresDone;
  const routineCard = pick && (
    <RoutineCard
      routine={pick.routine}
      label={pick.label}
      interactive={pick.isCurrent}
      completionAnimations={!adventure || completionAnimations}
      isTaskCompleted={(taskId) => routinesApi.isTaskCompletedToday(pick.routine.id, taskId, memberId)}
      onToggleTask={(taskId) => routinesApi.toggleTask(pick.routine, taskId)}
    />
  );
  const toggleChore = (choreId: string, done: boolean) => (
    done
      ? choresApi.uncompleteChore(choreId, memberId, guestActive ? 'guest' : undefined)
      : choresApi.completeChore(choreId, memberId, guestActive ? 'guest' : undefined)
  );

  function requestMissionUnlock(choreId: string, done: boolean) {
    return new Promise<Awaited<ReturnType<typeof toggleChore>> | null>((resolve, reject) => {
      pendingMission.current = {
        resume: () => { void toggleChore(choreId, done).then(resolve, reject); },
        cancel: () => resolve(null),
      };
      setUnlockMission(true);
    });
  }

  function finishMissionUnlock(unlocked: boolean) {
    const pending = pendingMission.current;
    pendingMission.current = null;
    setUnlockMission(false);
    if (unlocked) pending?.resume();
    else pending?.cancel();
  }

  async function toggleAdventureChore(choreId: string, done: boolean) {
    const needsProfile = access.managed && !guestActive;
    if (needsProfile && access.actor?.id !== memberId && access.actor?.role !== 'parent') {
      return requestMissionUnlock(choreId, done);
    }
    try {
      return await toggleChore(choreId, done);
    } catch (error) {
      if (needsProfile && error instanceof RewardApiError && error.status === 403) {
        return requestMissionUnlock(choreId, done);
      }
      throw error;
    }
  }

  return (
    <div className={`focus-view${adventure ? ' focus-view--adventure' : ''}`} style={{ '--focus-accent': member.color } as CSSProperties}>
      <header className="focus-header">
        <div className="focus-member">
          <span
            className="focus-avatar"
            style={{ borderColor: member.color, backgroundColor: member.color + '22' }}
          >
            {adventure && /^(https?:\/\/|data:image\/)/i.test(member.avatar)
              ? <img src={member.avatar} alt="" />
              : member.avatar}
          </span>
          <div>
            <div className="focus-greeting">{GREETINGS[getTimeOfDay(now)]},</div>
            <div className="focus-name">{member.name}</div>
          </div>
        </div>
        <button type="button" className="focus-clock" onClick={handleClockTap} aria-label="Clock">
          <div className="focus-time">
            {format(now, settings.timeFormat === '24h' ? 'HH:mm' : 'h:mm a')}
          </div>
          <div className="focus-date">{format(now, 'EEEE, MMMM d')}</div>
        </button>
      </header>

      <main className="focus-body">
        {onBackToDashboard && (
          <button type="button" className="btn btn--secondary focus-back" onClick={onBackToDashboard}>
            {t('photoFrame.backToDashboard')}
          </button>
        )}
        {!guestActive && <RewardEntry members={members} memberId={memberId} animations={completionAnimations}
          demoEnabled={adventure && settings.rewardShopEnabled} demoCurrency={settings.currencySymbol} />}
        {unlockMission && !guestActive && (
          <div className="reward-settings-gate" role="region" aria-label="Unlock to save your mission">
            <ProfileUnlock members={[member]} memberId={memberId} role={member.role} fixedProfile
              onClose={() => finishMissionUnlock(false)} onUnlocked={() => finishMissionUnlock(true)} />
          </div>
        )}
        {choreError && <p role="alert" className="reward-error">{choreError}</p>}
        {adventure ? (
          <>
            {settings.choresEnabled ? (
              <AdventureChores
                memberId={memberId}
                chores={choresApi.chores}
                dueChores={memberChores}
                completions={choresApi.completions}
                completedIds={completedChoreIds}
                loaded={choresApi.loaded}
                now={now}
                currencySymbol={settings.currencySymbol}
                payoutSchedule={settings.payoutSchedule}
                wallet={access.wallets?.find((entry) => entry.memberId === memberId)}
                managedWallet={access.managed && member.role === 'child' && !guestActive}
                streak={choresApi.streaks.find((entry) => entry.member_id === memberId)}
                completionAnimations={completionAnimations}
                onToggle={toggleAdventureChore}
              />
            ) : <div className="focus-empty">{t('app.choresDisabled')}</div>}
            {routineCard}
          </>
        ) : allDone ? (
          <div className="focus-celebration">
            <div className="focus-celebration-emoji">🎉</div>
            <div className="focus-celebration-title">All done — great job!</div>
          </div>
        ) : (
          <>
            {routineCard}
            <FocusChores
              chores={memberChores}
              completedIds={completedChoreIds}
              currencySymbol={settings.currencySymbol}
              onToggle={(choreId) => {
                setChoreError('');
                void toggleChore(choreId, completedChoreIds.has(choreId)).catch((error) =>
                  setChoreError(error instanceof Error ? error.message : 'Could not save that chore.'));
              }}
            />
            {!pick && memberChores.length === 0 && (
              <div className="focus-empty">
                Nothing scheduled yet. A parent can add routines and chores in Settings.
              </div>
            )}
          </>
        )}
      </main>

      {guestActive && <GuestBadge />}
      <HiddenCornerGesture
        ref={exitGestureRef}
        purpose="kid-display"
        memberName={member.name}
        corner={kioskHotCorner(settings.sidebarPosition || 'left')}
        members={members}
        guestPin={access.managed ? '' : settings.guestPin}
        serverGuestConfigured={access.guestConfigured}
        guestActive={guestActive}
        onEnterGuest={onEnterGuest}
        onExitGuest={onExitGuest}
        onGrantedChange={handleExitGranted}
      />

      <ScreenSaver
        enabled={settings.screenSaverEnabled}
        dimTimeoutMin={settings.dimTimeout}
        screenSaverTimeoutMin={settings.screenSaverTimeout}
      />
    </div>
  );
}
