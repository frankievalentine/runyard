import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api, call } from "../api.ts";
import { useYard } from "../lib/yard.ts";
import { sessionQuery } from "../lib/queries.ts";
import { setupSteps } from "../lib/setup.ts";
import { useSetupOver } from "../lib/setup-progress.ts";
import { Icon } from "./icons.tsx";
import { ErrorText } from "./ui.tsx";
import { Panel, ttButton } from "./tt.tsx";

/** Whether the signed-in admin hid the sidebar's Finish setup link, and a way to change it. */
export function useDismissed() {
  const { data: session } = useSuspenseQuery(sessionQuery);
  const queryClient = useQueryClient();
  const set = useMutation({
    mutationFn: (setupDismissed: boolean) => call(api.me.$patch({ json: { setupDismissed } })),
    onSuccess: (next) => queryClient.setQueryData(sessionQuery.queryKey, next),
  });
  // Shown at once rather than after the round trip.
  const dismissed = set.isPending ? set.variables : session.setupDismissed;
  return { dismissed, setDismissed: (value: boolean) => set.mutate(value), error: set.error };
}

/**
 * Setup in brief for Settings: one line per step, the way back into the setup flow, and a way to
 * hide or show the sidebar's Finish setup link.
 */
export function SetupSummary() {
  const view = useYard();
  const { dismissed, setDismissed, error } = useDismissed();
  // Put away with the setup flow once a job has run.
  if (useSetupOver()) return null;
  const steps = setupSteps(view);
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done)?.id;
  return (
    <Panel
      id="getting-started"
      title="Setup"
      meta={done === steps.length ? "Every step is done" : undefined}
      action={
        done < steps.length && (
          <Link to="/start" className={`${ttButton.primary} !px-3 !py-[6px] !text-[12.5px]`}>
            {done ? "Continue setup" : "Start setup"}
          </Link>
        )
      }
    >
      {done < steps.length && (
        <p className="px-4 pb-1.5 text-[12.5px] text-tt-ink-2">
          {done} of {steps.length} done
        </p>
      )}
      <ol className="pb-2">
        {steps.map((s) => (
          <li
            key={s.id}
            className={`flex items-center gap-2.5 px-4 py-2 text-[13px] ${s.done ? "" : "text-tt-ink-2"}`}
          >
            {s.done ? (
              <span className="text-tt-ok">
                <Icon name="check" size={15} />
              </span>
            ) : (
              <span
                aria-hidden
                className={`m-px size-[13px] flex-none rounded-full border-2 ${s.id === next ? "border-tt-ink" : "border-tt-rule-2"}`}
              />
            )}
            <span className={`min-w-0 flex-1 ${s.id === next ? "font-semibold text-tt-ink" : ""}`}>
              {s.title}
              <span className="sr-only">{s.done ? " (done)" : ""}</span>
            </span>
          </li>
        ))}
      </ol>
      {done < steps.length && (
        <div className="flex items-center justify-end border-t border-tt-rule px-4 py-2.5">
          <button
            type="button"
            onClick={() => setDismissed(!dismissed)}
            className="text-[12.5px] font-semibold text-tt-ink-2 hover:text-tt-ink"
          >
            {dismissed ? "Show Finish setup in the sidebar" : "Hide Finish setup from the sidebar"}
          </button>
        </div>
      )}
      {error ? <ErrorText className="border-t border-tt-rule px-4 py-2.5" error={error} /> : null}
    </Panel>
  );
}
