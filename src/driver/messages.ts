import type { MessageKey, Translator } from '../i18n';

export interface NoticeMessage {
  key: MessageKey;
  number?: string;
}

export function messageForCode(
  code: string | undefined,
  pairing: boolean,
): MessageKey | null {
  switch (code) {
    case 'NO_OPEN_SHIFT':
      return 'msg.noShift';
    case 'OFFLINE':
      return pairing ? 'pair.offline' : 'msg.noSignal';
    case 'LOCATION_PERMISSION_DENIED':
      return 'msg.needPermission';
    case 'LOCATION_DISABLED':
      return 'msg.locationOff';
    case 'ON_BREAK':
      return 'msg.onBreak';
    case 'STALE_FIX':
      return 'msg.returnLate';
    // Online but no answer in time (phone trial 03/12): say the store did not answer.
    case 'NO_RESPONSE':
      return 'msg.noResponse';
    case 'PAIRING_FAILED':
    case 'VALIDATION_ERROR':
      return pairing ? 'pair.failed' : 'msg.general';
    case 'RATE_LIMITED':
      return pairing ? 'pair.tooMany' : 'msg.general';
    case 'INVALID_PAIRING_CODE':
      return 'pair.scanInvalid';
    case 'SCAN_FAILED':
      return 'pair.scanFailed';
    case 'ORDER_NOT_YOURS':
    case 'ORDER_NOT_FOUND':
      return 'msg.orderGone';
    case 'ALREADY_RETURNED':
      return 'msg.alreadyReturned';
    case 'DISPATCH_DISABLED':
    case 'MODULE_REQUIRED':
      return 'msg.switchedOff';
    case 'SCAN_CANCELLED':
    case 'ALREADY_DELIVERED':
    case 'DRIVER_AUTH_REQUIRED':
    case 'DRIVER_DEVICE_REVOKED':
    case 'HTTP_401':
      return null;
    default:
      return 'msg.general';
  }
}

const UNKNOWN_ORDER = '—';

export function orderGone(number: string | null): NoticeMessage {
  return { key: 'msg.orderGone', number: number ?? UNKNOWN_ORDER };
}

export function returnMessage(
  key:
    | 'msg.returnTaken'
    | 'msg.returnSlow'
    | 'msg.returnRefused'
    | 'msg.alreadyReturned',
  number: string | null,
): NoticeMessage {
  return { key, number: number ?? UNKNOWN_ORDER };
}

/** A late refusal can arrive after the order has left the list, so its number is unknown. */
export function noticeText(t: Translator, message: NoticeMessage): string {
  if (message.key === 'msg.orderGone' && (!message.number || message.number === UNKNOWN_ORDER)) {
    return t('msg.orderGoneUnknown');
  }
  return t(message.key, message.number ? { number: message.number } : undefined);
}
