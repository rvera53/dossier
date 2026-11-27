"use client";

import { Dialog } from "radix-ui";

import { toast } from "@/components/toast";
import { buttonClassName } from "@/components/ui/button";
import { controlClassName } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { copyText } from "@/lib/copy-text";

/** The prompt in a claude.ai chat link (claudeChatUrl), or the link itself when it has none. */
export const promptOfChat = (url: string) => (URL.canParse(url) ? new URL(url).searchParams.get("q") : null) ?? url;

/**
 * The prompt for a Claude chat that takes over work Dossier has no AI model
 * for (#221), shown where you are instead of in a new tab: it's copied as it
 * opens, to paste into any Claude chat that has the Dossier connector.
 */
export function ClaudePromptDialog({
  prompt,
  chatUrl,
  copied,
  title,
  then,
  onClose,
}: {
  /** Null while it's closed. */
  prompt: string | null;
  chatUrl: string | null;
  /** Whether copying it as it opened worked. */
  copied: boolean;
  title: string;
  /** Where the result shows once Claude has saved it, e.g. "reload this page once Claude has saved the score". */
  then: string;
  onClose: () => void;
}) {
  const copy = async () => {
    if (!prompt) return;
    toast((await copyText(prompt)) ? "Prompt copied." : "Couldn't copy it. Select the text instead.");
  };
  return (
    <Dialog.Root open={prompt !== null} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 flex w-[min(560px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-dialog border border-line-popover bg-card p-6 shadow-menu">
          <Dialog.Title className="font-display text-[22px] leading-tight">{title}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted">
            {copied ? "The prompt is copied. " : ""}Paste it into a Claude chat that has your Dossier connector, then {then}.
          </Dialog.Description>
          <textarea
            readOnly
            aria-label="Prompt"
            value={prompt ?? ""}
            rows={6}
            onFocus={(event) => event.currentTarget.select()}
            className={cn(controlClassName, "resize-none px-3 py-[11px] font-mono text-[13px] leading-[1.6]")}
          />
          <div className="mt-1 flex flex-wrap justify-end gap-2">
            {chatUrl && (
              <a href={chatUrl} target="_blank" rel="noopener noreferrer" className={buttonClassName("secondary", "sm")}>
                Open in a new Claude chat
              </a>
            )}
            <button type="button" className={buttonClassName("secondary", "sm")} onClick={() => void copy()}>
              Copy prompt
            </button>
            <Dialog.Close className={buttonClassName("primary", "sm")}>Done</Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
