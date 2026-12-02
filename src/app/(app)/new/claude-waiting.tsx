"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/**
 * Local change: while Claude scores the posting in a chat, in place of the
 * reading's steps. The review takes over as soon as the score is saved.
 */
export function ClaudeWaiting({ error, onPrompt, onBack }: { error: string | null; onPrompt: () => void; onBack: () => void }) {
  return (
    <Card className="flex flex-col gap-[22px] px-9 py-10">
      {/* Takes focus when its step starts (E11-3). */}
      <h2 tabIndex={-1} className="font-display text-section">
        Waiting for Claude&apos;s score…
      </h2>
      <p className="max-w-[60ch] text-control text-ink">
        Paste the prompt into a Claude chat that has your Dossier connector. Claude reads the posting and your profile, and the review shows here as soon as it saves the score.
      </p>
      {error ? (
        <p role="alert" className="text-control text-error">
          {error}
        </p>
      ) : (
        <p role="status" className="text-meta text-muted">
          The posting is already in Saved. You can leave: the score shows there too.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={onPrompt}>
          Show the prompt again
        </Button>
        <Button variant="text" onClick={onBack}>
          ← Back to the posting
        </Button>
      </div>
    </Card>
  );
}
