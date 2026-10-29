import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeckRevisionEvent } from './live-sync';
import {
  DeckAuthError,
  DeckConflictError,
  deckEventsUrl,
  exportDeck,
  fetchDeck,
  flushDeck,
  openDeck,
  openDeckEvents,
  saveDeck
} from './api';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

/** Resolves only with the deck-load rejection, so its fields stay typed. */
async function fetchDeckRejection(): Promise<DeckAuthError> {
  try {
    await fetchDeck();
  } catch (cause) {
    return cause as DeckAuthError;
  }
  throw new Error('fetchDeck resolved unexpectedly');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('host API authentication', () => {
  it('loads the deck with the same-origin cookie only', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        html: '<main data-ppt-deck></main>',
        revision: 'r1',
        filePath: 'deck.html'
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    await fetchDeck();

    expect(fetchMock).toHaveBeenCalledWith('/api/deck');
  });

  it('carries the host code and deck path from an unreadable deck', async () => {
    const deckPath = 'C:\\decks\\options.html';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            error: 'deck-unreadable',
            message: `Could not read ${deckPath}. Restore the deck file.`,
            filePath: deckPath
          },
          500
        )
      )
    );

    const error = await fetchDeckRejection();

    expect(error).toBeInstanceOf(DeckAuthError);
    expect(error.status).toBe(500);
    expect(error.code).toBe('deck-unreadable');
    expect(error.filePath).toBe(deckPath);
  });

  it('reports an expired bootstrap without inventing a deck path', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ error: 'unauthorized' }, 401))
    );

    const error = await fetchDeckRejection();

    expect(error.code).toBe('unauthorized');
    expect(error.filePath).toBeUndefined();
  });

  it('keeps no code when the failure body is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<h1>boom</h1>', { status: 500 }))
    );

    const error = await fetchDeckRejection();

    expect(error.code).toBe('');
    expect(error.message).not.toContain('boom');
  });

  it('saves without an authorization header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ revision: 'r2' })
    );
    vi.stubGlobal('fetch', fetchMock);

    await saveDeck('<main data-ppt-deck></main>', 'r1');

    const call = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(call[0]).toBe('/api/deck');
    expect(call[1].method).toBe('PUT');
    expect(call[1].headers).toEqual({ 'content-type': 'application/json' });
    expect(call[1].credentials).toBeUndefined();
  });

  it('opens the event stream at the same-origin endpoint', () => {
    expect(deckEventsUrl()).toBe('/api/events');
  });

  it('carries the deck path from a 409 save conflict', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: 'conflict',
          revision: 'r3',
          filePath: '/decks/second.html'
        }),
        { status: 409, headers: { 'content-type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const error = await saveDeck('<main data-ppt-deck></main>', 'r1').catch(
      (cause: unknown) => cause
    );

    expect(error).toBeInstanceOf(DeckConflictError);
    expect(error).toMatchObject({
      revision: 'r3',
      filePath: '/decks/second.html'
    });
  });

  it('parses the opened file path from a revision event', () => {
    class FakeEventSource {
      static latest: FakeEventSource | null = null;
      readonly listeners = new Map<string, (event: Event) => void>();
      constructor(readonly url: string) {
        FakeEventSource.latest = this;
      }
      addEventListener(type: string, listener: (event: Event) => void) {
        this.listeners.set(type, listener);
      }
      emit(type: string, data: unknown): void {
        this.listeners.get(type)?.({
          data: JSON.stringify(data)
        } as MessageEvent<string>);
      }
    }
    vi.stubGlobal('EventSource', FakeEventSource);
    const events: DeckRevisionEvent[] = [];

    openDeckEvents((event) => events.push(event));
    FakeEventSource.latest?.emit('revision', {
      revision: 'r2',
      source: 'external',
      filePath: '/decks/second.html'
    });

    expect(events).toEqual([
      {
        type: 'revision',
        revision: 'r2',
        source: 'external',
        filePath: '/decks/second.html'
      }
    ]);
  });

  it('opens a deck path and surfaces its error code', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          html: '<main data-ppt-deck></main>',
          revision: 'r1',
          filePath: 'D:/decks/next.html',
          url: '/d/next.html'
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: 'not-found', message: 'Could not read it.' }),
          { status: 404, headers: { 'content-type': 'application/json' } }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(openDeck('next.html')).resolves.toMatchObject({
      url: '/d/next.html'
    });
    await expect(openDeck('missing.html')).rejects.toMatchObject({
      name: 'DeckOpenError',
      status: 404,
      code: 'not-found'
    });
    const call = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(call[0]).toBe('/api/open');
    expect(call[1].body).toBe(JSON.stringify({ path: 'next.html' }));
  });

  it('never exposes a raw error body and leaves a missing message empty', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'internal' }), {
          status: 500,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response('upstream boom', {
          status: 502,
          headers: { 'content-type': 'text/plain' }
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    // The editor supplies the localized fallback; the API layer must not
    // embed a language of its own.
    await expect(openDeck('deck.html')).rejects.toMatchObject({
      name: 'DeckOpenError',
      code: 'internal',
      message: ''
    });
    await expect(openDeck('deck.html')).rejects.toMatchObject({
      name: 'DeckOpenError',
      code: 'open-failed',
      message: ''
    });
  });

  it('exports and flushes with the cookie only', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ files: ['deck.pdf'] }))
      .mockResolvedValueOnce(jsonResponse({ revision: 'r2' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(exportDeck('pdf')).resolves.toEqual(['deck.pdf']);
    flushDeck('<main data-ppt-deck></main>', 'r1');
    await Promise.resolve();

    const exportCall = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(exportCall[0]).toBe('/api/export');
    expect(exportCall[1].headers).toEqual({
      'content-type': 'application/json'
    });

    const flushCall = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(flushCall[0]).toBe('/api/deck');
    expect(flushCall[1].keepalive).toBe(true);
    expect(flushCall[1].headers).toEqual({
      'content-type': 'application/json'
    });
  });
});
