'use client';

/**
 * Clinical notes for one session, inside the drill-down row — a list
 * (author, time, body) plus a composer that posts with a
 * `client_request_id` so retries can't double-post. Only the author sees
 * a delete affordance (the API also lets admins delete).
 *
 * Caregivers get 403 and undeployed endpoints 404 — both hide the section
 * quietly, matching the protocol-panel convention.
 */
import { useEffect, useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { ApiError, api } from '@/lib/client';
import { formatRelativeTime } from '@/lib/format';
import type { SessionNoteOut } from '@/lib/types';

export function SessionNotes({ sessionId }: { sessionId: string }) {
  const { accessToken, me } = useAuth();
  const [notes, setNotes] = useState<SessionNoteOut[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** 403/404 → render nothing rather than a scary error. */
  const [hidden, setHidden] = useState(false);
  const [draft, setDraft] = useState('');
  const [posting, setPosting] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    api
      .listSessionNotes(accessToken, sessionId)
      .then((rows) => {
        if (!cancelled) setNotes(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
          setHidden(true);
        } else {
          setLoadError(err instanceof ApiError ? err.message : 'Failed to load notes');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, sessionId]);

  async function addNote() {
    const body = draft.trim();
    if (!accessToken || body === '' || posting) return;
    setPosting(true);
    setComposerError(null);
    try {
      const note = await api.createSessionNote(accessToken, sessionId, {
        body,
        client_request_id: crypto.randomUUID(),
      });
      setNotes((prev) => [...(prev ?? []), note]);
      setDraft('');
    } catch (err) {
      setComposerError(err instanceof ApiError ? err.message : 'Failed to add the note');
    } finally {
      setPosting(false);
    }
  }

  async function deleteNote(noteId: string) {
    if (!accessToken || deletingId !== null) return;
    setDeletingId(noteId);
    setComposerError(null);
    try {
      await api.deleteSessionNote(accessToken, noteId);
      setNotes((prev) => prev?.filter((n) => n.id !== noteId) ?? prev);
    } catch (err) {
      setComposerError(err instanceof ApiError ? err.message : 'Failed to delete the note');
    } finally {
      setDeletingId(null);
    }
  }

  if (hidden) return null;

  return (
    <div data-testid="session-notes">
      <h4 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">
        Clinical notes
      </h4>
      {loadError !== null ? (
        <p role="alert" className="text-sm text-red-700">
          {loadError}
        </p>
      ) : notes === null ? (
        <p className="text-sm text-slate-500">Loading notes…</p>
      ) : (
        <div className="flex flex-col gap-2">
          {notes.length === 0 ? (
            <p className="text-sm text-slate-500">No clinical notes yet.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {notes.map((note) => (
                <li key={note.id} className="rounded-md border border-slate-200 bg-white px-3 py-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs text-slate-500">
                      <span className="font-medium text-slate-600">{note.author_name}</span> ·{' '}
                      {formatRelativeTime(note.created_at)}
                    </p>
                    {note.author_id === me?.user.id ? (
                      <button
                        type="button"
                        disabled={deletingId === note.id}
                        onClick={() => void deleteNote(note.id)}
                        aria-label={`Delete note by ${note.author_name}`}
                        className="shrink-0 text-xs text-slate-500 transition-colors hover:text-red-700 disabled:opacity-50"
                      >
                        {deletingId === note.id ? 'Deleting…' : 'Delete'}
                      </button>
                    ) : null}
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{note.body}</p>
                </li>
              ))}
            </ul>
          )}

          <textarea
            aria-label="New clinical note"
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Add a clinical note…"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-800"
          />
          {composerError !== null ? (
            <p role="alert" className="text-xs text-red-700">
              {composerError}
            </p>
          ) : null}
          <button
            type="button"
            disabled={posting || draft.trim() === ''}
            onClick={() => void addNote()}
            className="self-start rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-600 disabled:opacity-50"
          >
            {posting ? 'Adding…' : 'Add note'}
          </button>
        </div>
      )}
    </div>
  );
}
