import { describe, expect, it } from 'vitest';
import {
  bootstrapOrigin,
  hostErrorMessage,
  loadFailureMessage
} from './host-error';
import { DeckAuthError } from './api';
import type { MessageKey, Translator } from './i18n';
import { en } from './i18n/messages/en';
import { zhHant } from './i18n/messages/zh-Hant';
import { zhHans } from './i18n/messages/zh-Hans';

/** Mirrors the private i18n interpolator so copy is tested as rendered. */
function translatorFor(
  dictionary: Record<MessageKey, string>
): Translator {
  return (key, vars) => {
    const template = dictionary[key];
    if (!vars) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      Object.prototype.hasOwnProperty.call(vars, name)
        ? String(vars[name])
        : match
    );
  };
}

const t = translatorFor(en);
const WINDOWS_DECK = 'C:\\Users\\qa\\decks\\options.html';

describe('hostErrorMessage', () => {
  it('names the deck when the host reports it unreadable', () => {
    expect(
      hostErrorMessage(
        { code: 'deck-unreadable', filePath: WINDOWS_DECK },
        t,
        'Load failed (500)'
      )
    ).toBe(`Could not read ${WINDOWS_DECK}. Restore the file, or open another deck above.`);
  });

  it('falls back to the path-free copy when no deck path is carried', () => {
    expect(
      hostErrorMessage({ code: 'deck-unreadable' }, t, 'Load failed (500)')
    ).toBe(en['path.unreadable']);
  });

  it('renders the same key in both Chinese locales', () => {
    for (const dictionary of [zhHant, zhHans]) {
      const message = hostErrorMessage(
        { code: 'deck-unreadable', filePath: 'decks/options.html' },
        translatorFor(dictionary),
        ''
      );
      expect(message).toContain('decks/options.html');
      expect(message).not.toContain('{path}');
      expect(message).not.toContain('Could not read');
    }
  });

  it('maps every other host code to its existing key', () => {
    const cases: [string, MessageKey][] = [
      ['not-found', 'path.notFound'],
      ['invalid-path', 'path.invalid'],
      ['unsupported-extension', 'path.extension'],
      ['invalid-deck', 'path.invalidDeck'],
      ['unauthorized', 'path.unauthorized'],
      ['host-closing', 'path.hostClosing']
    ];
    for (const [code, key] of cases) {
      expect(hostErrorMessage({ code }, t, 'Load failed (500)')).toBe(en[key]);
    }
  });

  it('shows only the origin of a deck already open elsewhere', () => {
    const token = 'b6bbcf38-1f0e-4a11-9b0e-1a2b3c4d5e6f';
    const message = hostErrorMessage(
      {
        code: 'deck-already-open',
        url: `http://127.0.0.1:64192/?token=${token}`
      },
      t,
      ''
    );
    expect(message).toContain('http://127.0.0.1:64192');
    expect(message).not.toContain(token);
  });

  it('prefers a host-supplied message for an unknown code', () => {
    expect(
      hostErrorMessage(
        { code: 'payload-too-large', message: 'Deck updates are limited to 16 MiB.' },
        t,
        'Load failed (413)'
      )
    ).toBe('Deck updates are limited to 16 MiB.');
  });

  it('uses the caller fallback when an unknown code carries no message', () => {
    expect(hostErrorMessage({ code: 'nope' }, t, 'Load failed (500)')).toBe(
      'Load failed (500)'
    );
  });

  it('never leaks a JSON error body through the fallback', () => {
    const body = '{"error":"deck-unreadable","token":"secret-token"}';
    const message = hostErrorMessage(
      { code: '', message: '' },
      t,
      'Load failed (500)'
    );
    expect(message).toBe('Load failed (500)');
    expect(message).not.toContain(body);
  });
});

describe('bootstrapOrigin', () => {
  it('strips the session token from a bootstrap URL', () => {
    expect(
      bootstrapOrigin('http://127.0.0.1:64192/d/deck.html?token=abcd')
    ).toBe('http://127.0.0.1:64192');
  });

  it('returns an empty string for a missing or malformed URL', () => {
    expect(bootstrapOrigin(undefined)).toBe('');
    expect(bootstrapOrigin('not a url')).toBe('');
  });
});

describe('loadFailureMessage', () => {
  it('names the deck when a boot load finds it unreadable', () => {
    expect(
      loadFailureMessage(
        new DeckAuthError(500, 'deck-unreadable', WINDOWS_DECK),
        t
      )
    ).toBe(
      `Could not read ${WINDOWS_DECK}. Restore the file, or open another deck above.`
    );
  });

  it('tells an expired bootstrap to refresh instead of showing a status', () => {
    expect(loadFailureMessage(new DeckAuthError(401, 'unauthorized'), t)).toBe(
      en['path.unauthorized']
    );
  });

  it('localizes a status the host did not explain', () => {
    expect(loadFailureMessage(new DeckAuthError(503, ''), t)).toBe(
      'Load failed (503)'
    );
  });

  it('passes a non-host failure through untouched', () => {
    expect(loadFailureMessage(new Error('offline'), t)).toBe('offline');
    expect(loadFailureMessage('offline', t)).toBe('offline');
  });
});
