import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import type { InstallKind } from "@runyard/core";
import { useEffect, useState } from "react";
import { api, call } from "../../api.ts";
import { timeAgo } from "../../lib/format.ts";
import { useNow } from "../../lib/now.ts";
import { sessionQuery, updatesQuery } from "../../lib/queries.ts";
import { STAGE_LABEL, updatePhase } from "../../lib/update.ts";
import { CodeBlock, TtError } from "../machine/parts.tsx";
import { Chip, Panel, Row, ttButton } from "../tt.tsx";
import { DialogButtons, Kvh, Note, RowText, SIcon, TtDialog, rowButton } from "./parts.tsx";

const INSTALL: Record<InstallKind, string> = {
  docker: "Docker image",
  service: "Background service",
  terminal: "Started in a terminal",
  source: "From source",
};

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/**
 * Which Runyard this is and whether a newer one is out, from a daily look at GitHub's releases.
 * When one is, an admin updates a Runyard that runs as a service from here; other installs get
 * the command that updates this host the way it was installed.
 */
export function VersionPanel() {
  const { data: session } = useSuspenseQuery(sessionQuery);
  const admin = session.user?.role === "admin";
  /** The update this tab started, by its record. */
  const [startedId, setStartedId] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();
  const cached = queryClient.getQueryData(updatesQuery.queryKey);
  // While an update runs, ask every second and a half, through the restart.
  const following = startedId !== null || cached?.run?.result === null;
  const status = useQuery({
    ...updatesQuery,
    ...(following ? { refetchInterval: 1500, retry: false } : {}),
  });
  const now = useNow();
  const install = useMutation({
    mutationFn: (version: string) => call(api.updates.install.$post({ json: { version } })),
    onSuccess: (data) => {
      queryClient.setQueryData(updatesQuery.queryKey, data);
      setStartedId(data.run?.id ?? null);
      setConfirming(false);
    },
  });
  const check = useMutation({
    mutationFn: () => call(api.updates.check.$post()),
    onSuccess: (data) => queryClient.setQueryData(updatesQuery.queryKey, data),
  });
  const setEnabled = useMutation({
    mutationFn: (enabled: boolean) => call(api.updates.settings.$put({ json: { enabled } })),
    onSuccess: (data) => queryClient.setQueryData(updatesQuery.queryKey, data),
  });
  const s = status.data;
  const phase = updatePhase({
    run: s?.run ?? null,
    startedId,
    unreachable: status.isError,
    lastHeard: status.dataUpdatedAt,
    now,
  });
  useEffect(() => {
    // Runyard is back as the new version: load the dashboard it serves.
    if (phase.kind === "done" && startedId !== null) window.location.reload();
    if (phase.kind === "failed") setStartedId(null);
  }, [phase.kind, startedId]);
  const run = s?.run ?? null;
  const target = s?.latest?.version;
  /** The last update failed and its release is still the one on offer. */
  const failed = run?.result === "failed" && s?.available && run.to === target ? run : null;
  return (
    <Panel
      id="version"
      title="Version"
      meta={
        s?.available ? (
          <Chip tone="busy">Update available</Chip>
        ) : s?.latest && !s.error ? (
          <Chip tone="ok">Up to date</Chip>
        ) : undefined
      }
    >
      {status.error && !following && <TtError className="px-4 pb-3" error={status.error} />}
      {s && (
        <>
          <Row className="!border-t-0">
            <SIcon name="update" />
            <RowText
              title={`Runyard ${s.current}`}
              detail={
                <>
                  {INSTALL[s.install]}
                  {s.available && s.latest
                    ? ` · ${s.latest.version} is out${s.latest.publishedAt ? `, released ${day(s.latest.publishedAt)}` : ""}`
                    : s.checkedAt
                      ? ` · Checked ${timeAgo(s.checkedAt, now)}`
                      : s.enabled
                        ? " · Not checked yet"
                        : " · Daily check off"}
                  {run?.result === "succeeded" && run.to === s.current && run.finishedAt
                    ? ` · Updated from ${run.from} by ${run.by} ${timeAgo(run.finishedAt, now)}`
                    : ""}
                </>
              }
            />
            {s.latest && (
              <a
                href={s.latest.url}
                target="_blank"
                rel="noreferrer"
                className={rowButton.secondary}
              >
                {s.available ? "What's new" : "Release notes"}
              </a>
            )}
          </Row>
          {s.error && <Note className="!text-tt-ink-3">{s.error}</Note>}
          {admin && s.available && s.latest && s.steps && (
            <div className="border-t border-tt-rule pb-3.5">
              <Kvh>Update to {s.latest.version}</Kvh>
              {phase.kind === "working" || phase.kind === "away" || phase.kind === "done" ? (
                <div className="mx-4 mt-1.5" role="status">
                  <Chip tone="busy">
                    {phase.kind === "working"
                      ? STAGE_LABEL[phase.stage](s.latest.version)
                      : phase.kind === "done"
                        ? `Updated to ${s.latest.version}`
                        : "Restarting"}
                  </Chip>
                  <p className="mt-2 text-[12px] text-tt-ink-3">
                    {phase.kind === "away" && phase.overdue
                      ? "Runyard hasn't come back. Check its log on the host; Upgrading in the docs says how to go back to the previous version."
                      : "Leave this page open. Runyard restarts when the download has passed its checks, and the dashboard reconnects on its own."}
                  </p>
                </div>
              ) : (
                <>
                  {failed && (
                    <p role="alert" className="mx-4 mt-1.5 text-[12.5px] font-medium text-tt-bad">
                      The update didn't go through. {failed.error}
                    </p>
                  )}
                  {s.oneClick && (
                    <div className="mx-4 mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-2">
                      <button
                        type="button"
                        className={rowButton.primary}
                        onClick={() => {
                          install.reset();
                          setConfirming(true);
                        }}
                      >
                        {failed ? "Try again" : `Update to ${s.latest.version}`}
                      </button>
                      <span className="min-w-0 flex-1 basis-56 text-[12px] text-tt-ink-3">
                        Runyard downloads it, checks it against the release's checksums and
                        restarts. It takes about a minute.
                      </span>
                    </div>
                  )}
                  {(!s.oneClick || failed) && (
                    <>
                      {s.steps.command && (
                        <CodeBlock
                          className="mx-4 mt-2.5"
                          label={s.oneClick ? "Or update by hand" : "Command"}
                          text={s.steps.command}
                        />
                      )}
                      <p className="mx-4 mt-2 text-[12px] text-tt-ink-3">{s.steps.note}</p>
                    </>
                  )}
                </>
              )}
              <TtDialog
                open={confirming}
                onOpenChange={setConfirming}
                title={`Update Runyard to ${s.latest.version}?`}
              >
                <p className="text-[13.5px] text-tt-ink-2">
                  Runyard {s.current} downloads {s.latest.version} from GitHub, checks it against
                  the release's checksums, then replaces itself and restarts. The dashboard is away
                  for a few seconds. Runners and their jobs keep going.
                </p>
                <p className="mt-2 text-[13.5px] text-tt-ink-2">
                  Runyard {s.current} and its database stay on the host, in case you need to go
                  back.
                </p>
                <TtError className="mt-2" error={install.error} />
                <DialogButtons>
                  <button
                    type="button"
                    className={ttButton.secondary}
                    onClick={() => setConfirming(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={ttButton.primary}
                    onClick={() => install.mutate(s.latest!.version)}
                    disabled={install.isPending}
                  >
                    {install.isPending ? "Starting…" : `Update to ${s.latest.version}`}
                  </button>
                </DialogButtons>
              </TtDialog>
            </div>
          )}
          {admin && (
            <Row>
              {/* The box sits where the row above has its icon, and the words line up with its
                  title, so the two rows read as one list. */}
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-[13px] text-tt-ink-2">
                <span className="flex w-[18px] flex-none justify-center">
                  <input
                    type="checkbox"
                    className="accent-tt-ink"
                    checked={s.enabled}
                    onChange={(e) => setEnabled.mutate(e.target.checked)}
                  />
                </span>
                Check GitHub for a new release once a day
              </label>
              <button
                type="button"
                className={rowButton.secondary}
                onClick={() => check.mutate()}
                disabled={check.isPending}
              >
                {check.isPending ? "Checking…" : "Check now"}
              </button>
            </Row>
          )}
          <TtError className="px-4 pb-3" error={check.error ?? setEnabled.error} />
        </>
      )}
    </Panel>
  );
}
