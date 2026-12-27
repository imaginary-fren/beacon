import { useEffect, useState, type CSSProperties } from 'react';
import { ArrowLeft, ClipboardList, Gift, House, Smile, Users } from 'lucide-react';
import { rewardOperation } from '../../api/reward-shop';
import type { useChores } from '../../hooks/useChores';
import type { BeaconSettings } from '../../hooks/useSettings';
import { useTranslation } from '../../i18n';
import type { ChoreCompletion, FamilyMember } from '../../types/family';
import { KidsCatalogue } from '../ChoreCatalogue';
import { useRewardSession } from '../rewards/RewardSession';
import { RewardShopPanel } from '../rewards/RewardShopPanel';
import { AdventureChores } from './AdventureChores';

export function KidsModeButton({ onEnter }: { onEnter: () => void }) {
  const { t } = useTranslation();
  const { lock, refresh } = useRewardSession();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function enter() {
    setBusy(true);
    setFailed(false);
    try {
      // Invalidate the PIN cookie on the server before handing over the display.
      await lock();
      await refresh();
      onEnter();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="kids-entry">
      <button className="settings-btn settings-btn--primary" type="button" disabled={busy} onClick={enter}>
        <Smile aria-hidden="true" />{t('kids.title')}
      </button>
      {failed && <span role="alert">{t('kids.lockFailed')}</span>}
    </div>
  );
}

function Avatar({ member }: { member: FamilyMember }) {
  return (
    <span className="focus-avatar" aria-hidden="true" style={{ borderColor: member.color }}>
      {/^(https?:\/\/|data:image\/)/i.test(member.avatar)
        ? <img src={member.avatar} alt="" /> : member.avatar || <Smile />}
    </span>
  );
}

export function KidsMode({ members, choresApi, settings, onExit }: {
  members: FamilyMember[];
  choresApi: ReturnType<typeof useChores>;
  settings: Pick<BeaconSettings, 'currencySymbol' | 'payoutSchedule' | 'adventureShortcutAnimations'>;
  onExit: () => void;
}) {
  const { t } = useTranslation();
  const { access, refresh } = useRewardSession();
  const [selected, setSelected] = useState<string | null>(null);
  const [section, setSection] = useState<'chores' | 'catalogue' | 'shop'>('chores');
  const children = members.filter((member) => member.role === 'child');
  const child = children.find((member) => member.id === selected);
  const switchProfile = () => setSelected(null);
  const back = () => setSection('chores');

  useEffect(() => {
    if (!access.enabled && section === 'shop') setSection('chores');
  }, [access.enabled, section]);

  if (child && section === 'shop' && access.enabled) {
    return <div className="kids-mode">
      <RewardShopPanel key={child.id} members={children} kids={{ child, onSwitch: switchProfile }}
        animations={settings.adventureShortcutAnimations} onClose={back} />
    </div>;
  }
  const catalogue = child && section === 'catalogue';
  const due = child ? choresApi.getChoresForMember(child.id) : [];
  const claims = (access.choreBoard ?? []).flatMap((claim) => {
    if (!child || claim.memberId !== child.id) return [];
    const chore = choresApi.chores.find((item) => item.id === claim.choreId);
    if (!chore?.catalogue) return [];
    const owner = members.find((member) => member.id === claim.ownerId);
    const label = ['Catalogue', owner?.name, claim.scheduledFor].filter(Boolean).join(' · ');
    return [{ ...chore, claim, name: chore.name + ' · ' + label }];
  });
  const done = new Set(choresApi.completionsToday
    .filter((completion) => completion.member_id === selected)
    .map((completion) => completion.chore_id));

  async function complete(choreId: string, completed: boolean, catalogueId?: string) {
    if (!child || completed) return null;
    try {
      const result = await rewardOperation<{ completion: ChoreCompletion }>('kids-chore', { choreId, memberId: child.id, catalogueId });
      await choresApi.refresh();
      return [result.completion];
    } finally {
      await refresh();
    }
  }

  return (
    <div className="focus-view focus-view--adventure kids-mode" style={{ '--focus-accent': child?.color } as CSSProperties}>
      <header className="focus-header">
        <div className="focus-member">
          {child && <Avatar member={child} />}
          <strong className="focus-name">{child ? child.name : t('kids.title')}</strong>
        </div>
        <div className="kids-navigation">
          {child && <button className="settings-btn" type="button" onClick={switchProfile}>
            <Users aria-hidden="true" />{t('kids.switch')}
          </button>}
          {catalogue ? <button type="button" className="settings-btn" onClick={back}>
            <ArrowLeft aria-hidden="true" />Back to chores
          </button> : <button type="button" className="settings-btn" onClick={onExit}>
            <House aria-hidden="true" />{t('photoFrame.backToDashboard')}
          </button>}
        </div>
      </header>
      <main className="focus-body">
        {catalogue ? (
          <KidsCatalogue key={child.id} memberId={child.id} members={members} chores={choresApi.chores}
            currency={access.currencySymbol ?? settings.currencySymbol} />
        ) : child ? <>
          <nav className="kids-navigation kids-sections" aria-label={t('kids.title')}>
            {access.enabled && <button type="button" className="settings-btn settings-btn--primary" onClick={() => setSection('shop')}>
              <Gift aria-hidden="true" />Reward Shop
            </button>}
            <button type="button" className="settings-btn settings-btn--primary" onClick={() => setSection('catalogue')}>
              <ClipboardList aria-hidden="true" />Chore Catalogue
            </button>
          </nav>
          <AdventureChores key={child.id} memberId={child.id} chores={choresApi.chores} dueChores={[...due, ...claims]}
            completions={choresApi.completions} completedIds={done} loaded={choresApi.loaded} now={new Date()}
            currencySymbol={access.currencySymbol ?? settings.currencySymbol} payoutSchedule={settings.payoutSchedule}
            completionAnimations={settings.adventureShortcutAnimations} managedWallet={false} completeOnly
            streak={choresApi.getStreakForMember(child.id)} onToggle={complete} />
        </> : (
          <>
            <h1>{t('kids.choose')}</h1>
            {!children.length && <p>{t('kids.empty')}</p>}
            <div className="kids-profiles">
              {children.map((member) => (
                <button type="button" key={member.id} onClick={() => setSelected(member.id)}>
                  <Avatar member={member} />{member.name}
                </button>
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
