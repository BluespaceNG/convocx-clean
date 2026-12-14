/**
 * Public CSAT survey page (Chatwoot CSAT parity) — rendered at
 * #/csat/{conversationId} WITHOUT auth (the conversation id is an
 * unguessable uuid, the same trust model as the attachment proxy).
 * The customer rates 1-5 with faces + optional feedback; one response
 * per conversation.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core';
import './pages.css';

const FACES = ['😡', '🙁', '😐', '🙂', '😍'];

export function CsatSurveyPage({ conversationId }: { conversationId: string }) {
  const [rating, setRating] = useState<number | null>(null);
  const [feedback, setFeedback] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [alreadyRated, setAlreadyRated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    fetch(`/api/csat/${encodeURIComponent(conversationId)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((r: { sent?: boolean; rating?: number | null }) => {
        if (r.rating) {
          setAlreadyRated(true);
          setRating(r.rating);
        }
      })
      .catch(() => setNotFound(true));
  }, [conversationId]);

  const submit = useCallback(async () => {
    if (!rating) return;
    try {
      const res = await fetch(`/api/csat/${encodeURIComponent(conversationId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating, feedback: feedback || undefined }),
      });
      if (!res.ok && res.status !== 409) throw new Error(String(res.status));
      if (res.status === 409) setAlreadyRated(true);
      setSubmitted(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('409')) {
        setAlreadyRated(true);
        setSubmitted(true);
      } else {
        setError(msg || 'Could not submit rating');
      }
    }
  }, [conversationId, rating, feedback]);

  if (notFound) {
    return (
      <div className="ccx-csat-page">
        <div className="ccx-csat__card">
          <h1>Survey unavailable</h1>
          <p>This survey link is no longer valid.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="ccx-csat-page" data-testid="csat-survey">
      <div className="ccx-csat__card">
        <div className="ccx-csat__brand">ConvoCX</div>
        {submitted || alreadyRated ? (
          <>
            <h1>Thank you! 🙏</h1>
            <p>Your feedback helps us improve. Rating recorded: {rating}/5.</p>
          </>
        ) : (
          <>
            <h1>How did we do?</h1>
            <p>Rate this conversation from 1 to 5.</p>
            <div className="ccx-csat__faces" data-testid="csat-faces">
              {FACES.map((face, i) => (
                <button
                  key={face}
                  type="button"
                  className={`ccx-csat__face${rating === i + 1 ? ' is-active' : ''}`}
                  onClick={() => setRating(i + 1)}
                  aria-label={`Rate ${i + 1} of 5`}
                  data-testid={`csat-face-${i + 1}`}
                >
                  {face}
                </button>
              ))}
            </div>
            <textarea
              className="ccx-csat__feedback"
              placeholder="Tell us more (optional)"
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              rows={3}
              data-testid="csat-feedback"
            />
            <Button
              label="Submit rating"
              variant="primary"
              isDisabled={!rating}
              onClick={() => void submit()}
              data-testid="csat-submit"
            />
            {error && <p className="ccx-csat__error">{error}</p>}
          </>
        )}
      </div>
    </div>
  );
}
