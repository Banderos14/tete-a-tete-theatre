import { useId, useRef } from 'react';
import { useScrollLock } from '../../../hooks/useScrollLock';
import { useModalA11y } from '../../../hooks/useModalA11y';
import styles from './ConfirmDialog.module.scss';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  loading?: boolean;
  /** Подтверждение недоступно, даже если диалог открыт (например, не хватает лимита). */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmLabel,
  cancelLabel,
  loading = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useScrollLock(isOpen);
  // alertdialog: скринридер сразу зачитывает вопрос; фокус уходит внутрь и не покидает
  // диалог, Escape отменяет, после закрытия фокус возвращается на кнопку-инициатор.
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const messageId = useId();
  useModalA11y(isOpen, onCancel, dialogRef);
  if (!isOpen) return null;

  return (
    <div className={styles.overlay} onClick={onCancel}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        onClick={e => e.stopPropagation()}
      >
        <p id={titleId} className={styles.title}>{title}</p>
        <p id={messageId} className={styles.message}>{message}</p>
        <div className={styles.actions}>
          <button
            className={styles.confirmBtn}
            disabled={loading || confirmDisabled}
            onClick={onConfirm}
          >
            {loading ? 'Подождите…' : confirmLabel}
          </button>
          <button
            className={styles.cancelBtn}
            disabled={loading}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
