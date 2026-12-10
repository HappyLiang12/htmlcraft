import { DeckAuthError } from './api';
import type { Translator } from './i18n';

export interface HostErrorInfo {
  code: string;
  message?: string;
  url?: string;
  filePath?: string;
}

/** The bootstrap URL carries the session token; never echo it to the user. */
export function bootstrapOrigin(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export function hostErrorMessage(
  error: HostErrorInfo,
  t: Translator,
  fallback: string
): string {
  switch (error.code) {
    case 'invalid-path':
      return t('path.invalid');
    case 'not-found':
      return t('path.notFound');
    case 'unsupported-extension':
      return t('path.extension');
    case 'invalid-deck':
      return t('path.invalidDeck');
    case 'unauthorized':
      return t('path.unauthorized');
    case 'host-closing':
      return t('path.hostClosing');
    case 'deck-unreadable':
      return error.filePath
        ? t('path.unreadableAt', { path: error.filePath })
        : t('path.unreadable');
    case 'deck-already-open': {
      const origin = bootstrapOrigin(error.url);
      return origin
        ? t('path.alreadyOpen', { url: origin })
        : t('path.alreadyOpenOther');
    }
    default:
      return error.message || fallback;
  }
}

/**
 * The DeckAuthError message is an English status sentence, so a host failure is
 * mapped from its code and never shown from its message.
 */
export function loadFailureMessage(cause: unknown, t: Translator): string {
  if (cause instanceof DeckAuthError) {
    return hostErrorMessage(
      { code: cause.code, filePath: cause.filePath },
      t,
      `${t('common.loadFailed')} (${cause.status})`
    );
  }
  return cause instanceof Error ? cause.message : String(cause);
}
