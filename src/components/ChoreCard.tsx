import { useId, useState, useRef } from 'react';
import { ClipboardList, Pencil, Trash2 } from 'lucide-react';
import { Chore, STAR_CURRENCY, formatChoreValue } from '../types/family';
import { useTranslation } from '../i18n';

interface ChoreCardProps {
  chore: Chore;
  isCompleted: boolean;
  readOnly?: boolean;
  onComplete: () => void;
  onUncomplete: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  currencySymbol?: string;
  /** Today's completion was recorded with by: 'guest'. */
  checkedOffByGuest?: boolean;
}

export function ChoreCard({
  chore,
  isCompleted,
  readOnly = false,
  onComplete,
  onUncomplete,
  onEdit,
  onDelete,
  currencySymbol = '$',
  checkedOffByGuest = false,
}: ChoreCardProps) {
  const { t } = useTranslation();
  const rewardId = useId();
  const [animating, setAnimating] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const [swiped, setSwiped] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleToggle = () => {
    if (swiped) return;
    if (isCompleted) {
      onUncomplete();
      return;
    }
    setAnimating(true);
    onComplete();
    setTimeout(() => setAnimating(false), 600);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    setSwiped(false);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const diff = e.changedTouches[0].clientX - touchStartX.current;
    // Swipe left to "skip" — just visual feedback
    if (diff < -80) {
      setSwiped(true);
      setTimeout(() => setSwiped(false), 2000);
    }
    touchStartX.current = null;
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
  const showGuest = isCompleted && checkedOffByGuest;

  return (
    <div
      className={`chore-card ${isCompleted ? 'chore-card--done' : ''} ${swiped ? 'chore-card--swiped' : ''}`}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <button
        type="button"
        className="chore-card-toggle"
        disabled={readOnly}
        onClick={handleToggle}
        aria-label={isCompleted ? `Undo ${chore.name}` : `Complete ${chore.name}`}
        aria-describedby={value ? rewardId : undefined}
      >
        <span className="chore-card-icon" aria-hidden="true">{chore.icon || <ClipboardList size={20} />}</span>
        <span className={`chore-card-title${isCompleted ? ' chore-card-title--done' : ''}`}>{chore.name}</span>
        {value && (
          <span className="chore-card-reward" id={rewardId}>
            {currencySymbol === STAR_CURRENCY && chore.value_cents > 0 ? `+${value}` : value}
          </span>
        )}
        <span
          className={`chore-checkbox ${isCompleted ? 'chore-checkbox--checked' : ''} ${animating ? 'chore-checkbox--bounce' : ''}`}
          aria-hidden="true"
        >
          {isCompleted && (
            <svg className="chore-checkmark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
              <polyline points="4 12 10 18 20 6" />
            </svg>
          )}
        </span>
      </button>

      {(showGuest || onEdit || onDelete) && (
        <div className="chore-card-footer">
          {showGuest && <span className="guest-checked-label">{t('chores.checkedOffByGuest')}</span>}
          {(onEdit || onDelete) && (
            <div className="chore-card-actions">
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
          )}
        </div>
      )}

      {swiped && <div className="chore-card-skip">Skipped</div>}
    </div>
  );
}
