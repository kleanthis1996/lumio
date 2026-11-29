import { useState } from 'react';
import { useT } from '../../i18n';
import { PIN_LENGTH } from '../../stores/experience';
import { Icon } from '../icons';
import { Modal } from './Modal';

/** D-pad friendly PIN entry: an on-screen number pad, no keyboard needed. */
export function PinPad({ title, message, error, onSubmit, onClose }: { title: string; message?: string; error?: string; onSubmit: (pin: string) => void; onClose: () => void }) {
  const { t } = useT();
  const [digits, setDigits] = useState('');
  const press = (d: string) => {
    const next = (digits + d).slice(0, PIN_LENGTH);
    setDigits(next);
    if (next.length === PIN_LENGTH) {
      onSubmit(next);
      setDigits('');
    }
  };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'cancel'];
  return (
    <Modal title={title} onClose={onClose}>
      {message ? <p className="pin__message">{message}</p> : null}
      <div className="pin__dots" aria-label={t('pin.entered', { count: digits.length, total: PIN_LENGTH })}>
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <span key={i} className={`pin__dot ${i < digits.length ? 'is-filled' : ''}`} />
        ))}
      </div>
      {error ? (
        <p className="pin__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pin__pad">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="pin__row" data-nav-row={`pin-${row}`}>
            {keys.slice(row * 3, row * 3 + 3).map((k) =>
              k === 'del' ? (
                <button key={k} type="button" className="pin__key pin__key--fn" data-nav="" aria-label={t('pin.delete')} onClick={() => setDigits(digits.slice(0, -1))}>
                  <Icon name="back" /> {t('pin.delete')}
                </button>
              ) : k === 'cancel' ? (
                <button key={k} type="button" className="pin__key pin__key--fn" data-nav="" onClick={onClose}>
                  {t('common.cancel')}
                </button>
              ) : (
                <button key={k} type="button" className="pin__key" data-nav="" data-nav-id={`pin:${k}`} data-nav-autofocus={k === '1' ? '' : undefined} onClick={() => press(k)}>
                  {k}
                </button>
              ),
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
}
