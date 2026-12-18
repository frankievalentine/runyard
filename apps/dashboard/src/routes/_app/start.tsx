import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { AddMachine } from "../../components/AddMachine.tsx";
import { MachineChanges, MachineRunners } from "../../components/changes.tsx";
import { ConnectionRows, Connect } from "../../components/settings/ForgejoParts.tsx";
import { AppRows, CreateApp } from "../../components/settings/GithubParts.tsx";
import { Icon } from "../../components/icons.tsx";
import { PoolForm } from "../../components/PoolForm.tsx";
import { Notice } from "../../components/settings/parts.tsx";
import { PageHead, Panel, TtButton, ttButton } from "../../components/tt.tsx";
import { UseInWorkflow } from "../../components/UseInWorkflow.tsx";
import { useJobsSeen } from "../../lib/calendar.ts";
import { checksQuery, sessionQuery } from "../../lib/queries.ts";
import { machineToConnect, nextStop, startStops, type StartStop } from "../../lib/setup.ts";
import { listOf, runnerFor, unpooledAccounts } from "../../lib/pools.ts";
import { useYard } from "../../lib/yard.ts";

type StopId = StartStop["id"];
const STOP_IDS: StopId[] = ["forge", "machine", "pool", "runners", "job"];

type Search = {
  /** The stop on screen; without it, the first one not done. */
  step?: StopId;
  /** The machine being added, so a reload stays on its setup. */
  machine?: string;
  /** GitHub's redirect back after creating the app: its id, or why it failed. */
  created?: string;
  error?: string;
};

const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export const Route = createFileRoute("/_app/start")({
  validateSearch: (search: Record<string, unknown>): Search => ({
    step: STOP_IDS.find((id) => id === search.step),
    machine: text(search.machine),
    created: text(search.created),
    error: text(search.error),
  }),
  // Once a job has run, setup is over: the flow is put away and its address goes to the Board.
  beforeLoad: async ({ context }) => {
    const session = await context.queryClient.ensureQueryData(sessionQuery);
    if (session.setupOver) throw redirect({ to: "/" });
  },
  component: SetUp,
});

/**
 * Setting Runyard up, one stop after another: connect a forge, add a machine, create a pool and
 * run its review, then send a first job. Each stop is done here, with the same parts as its full
 * page, and the flow moves on only when the admin says so. What's done is read from what exists,
 * so leaving and coming back (or going to GitHub and back) picks up where things stand.
 */
function SetUp() {
  const view = useYard();
  const { data: session } = useSuspenseQuery(sessionQuery);
  const admin = session.user?.role === "admin";
  const jobsSeen = useJobsSeen();
  const { stops, current, finished: allDone } = startStops(view, jobsSeen);
  // A first job ends setup, even with a step left undone; the page then shows the yard running.
  const finished = allDone || jobsSeen;
  const search = Route.useSearch();
  const navigate = useNavigate();
  // Without a step in the address, the first stop not done when the page opened: it stays on
  // screen as things finish (a run, a machine calling in) until the admin says Continue.
  const [opened] = useState(current);
  const shown = search.step ? STOP_IDS.indexOf(search.step) : opened;
  const stop = stops[shown]!;

  const goTo = (index: number | null) =>
    void navigate({
      to: "/start",
      search: index === null ? { step: "job" } : { step: stops[index]!.id },
    });
  const next = () => {
    const to = nextStop(stops, shown);
    // Everything's done: the job stop shows the yard running.
    goTo(to ?? stops.length - 1);
  };

  if (!admin) {
    return (
      <div>
        <PageHead title="Set up Runyard" />
        <Panel>
          <p className="px-4 py-4 text-[14px] text-tt-ink-2">
            An admin sets Runyard up. Once a pool is running, its jobs appear on the Board.
          </p>
        </Panel>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col">
      <PageHead
        title="Set up Runyard"
        lede={
          finished
            ? "Your first job has run, so setup is done."
            : "Each step is done here. Leave any time: Finish setup brings you back."
        }
      />
      <Steps stops={stops} shown={shown} onSelect={goTo} />
      <div className="mt-[18px] flex flex-1 flex-col gap-[18px]">
        {stop.id === "forge" && <ForgeStop stop={stop} search={search} next={next} />}
        {stop.id === "machine" && (
          <MachineStop
            stop={stop}
            machineId={search.machine}
            onMachine={(id) =>
              void navigate({
                to: "/start",
                search: { step: "machine", machine: id || undefined },
                replace: true,
              })
            }
            next={next}
          />
        )}
        {stop.id === "pool" && (
          <PoolStop stop={stop} next={next} back={() => goTo(STOP_IDS.indexOf("machine"))} />
        )}
        {stop.id === "runners" && <RunnersStop stop={stop} next={next} />}
        {stop.id === "job" && (finished ? <Running /> : <JobStop />)}
      </div>
    </div>
  );
}

/**
 * The stops in a row: done ones ticked, the one on screen marked. Any stop can be opened, so a
 * skipped one is a click away.
 */
function Steps({
  stops,
  shown,
  onSelect,
}: {
  stops: StartStop[];
  shown: number;
  onSelect: (index: number) => void;
}) {
  return (
    <nav aria-label="Setup steps">
      {/* Phones show the current step alone. Until there's room for every name (xl), the other
          steps shrink to their numbers and the current one takes the rest of the row. */}
      <ol className="flex gap-1.5">
        {stops.map((s, i) => {
          const on = i === shown;
          return (
            <li key={s.id} className={on ? "min-w-0 flex-1" : "max-lg:hidden xl:min-w-0 xl:flex-1"}>
              <button
                type="button"
                onClick={() => onSelect(i)}
                aria-current={on ? "step" : undefined}
                className={`flex w-full items-center gap-2.5 rounded-[10px] border px-3 py-2.5 text-left text-[13.5px] ${
                  on
                    ? "border-tt-ink bg-tt-card font-bold text-tt-ink shadow-[inset_0_0_0_1px_var(--tt-ink)]"
                    : "border-tt-rule bg-tt-card font-semibold text-tt-ink-2 hover:border-tt-ink-3 hover:text-tt-ink"
                }`}
              >
                <span
                  aria-hidden
                  className={`grid size-6 flex-none place-items-center rounded-full text-[12px] font-bold ${
                    s.done
                      ? "bg-tt-ok-bg text-tt-ok-ink"
                      : on
                        ? "bg-tt-inv text-tt-on-inv"
                        : "border border-tt-rule-2 text-tt-ink-3"
                  }`}
                >
                  {s.done ? <Icon name="check" size={13} /> : i + 1}
                </span>
                <span className={`min-w-0 truncate ${on ? "" : "max-xl:sr-only"}`}>
                  <span className="lg:hidden">
                    Step {i + 1} of {stops.length}:{" "}
                  </span>
                  {s.label}
                  <span className="sr-only">{s.done ? " (done)" : ""}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** A stop's heading: what it's for, and where things stand. */
function StopHead({
  stop,
  note,
  children,
}: {
  stop: StartStop;
  /** A second line under the stop's state, such as what can wait until later. */
  note?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-[24px] leading-none font-extrabold [font-stretch:78%] lg:text-[28px]">
          {stop.label}
        </h2>
        <p className="mt-1.5 max-w-[70ch] text-[14px] text-tt-ink-2">{stop.detail}</p>
        {note && <p className="mt-0.5 max-w-[70ch] text-[13px] text-tt-ink-3">{note}</p>}
      </div>
      {children}
    </div>
  );
}

/**
 * Every stop's foot, pinned to the bottom of the window so it's always in reach: Skip for now,
 * where the stop stands, and Continue. A done stop turns the bar green and Continue orange.
 */
function ActionBar({
  stop,
  next,
  note,
}: {
  stop: StartStop;
  next: () => void;
  /** What's missing while the stop isn't done. */
  note?: string;
}) {
  return (
    <div
      className={`sticky bottom-0 z-10 mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3 shadow-[0_-12px_24px_-16px_rgba(0,0,0,.45)] ${
        // The green is translucent in the dark theme, so it sits on the card's colour: pinned,
        // the bar must hide what scrolls under it.
        stop.done
          ? "border-tt-ok bg-tt-card bg-[linear-gradient(var(--tt-ok-bg),var(--tt-ok-bg))]"
          : "border-tt-rule bg-tt-card"
      }`}
    >
      <p
        className={`flex min-w-0 flex-1 basis-60 items-center gap-2 text-[13.5px] ${
          stop.done ? "font-semibold text-tt-ok-ink" : "text-tt-ink-2"
        }`}
      >
        {stop.done && <Icon name="check" size={16} />}
        {stop.done ? stop.detail : (note ?? "Finish this step to continue.")}
      </p>
      <span className="flex items-center gap-2 max-sm:w-full">
        <Link
          to="/"
          className="px-2 text-[13px] font-semibold text-tt-ink-2 hover:text-tt-ink max-sm:flex-1"
        >
          Skip for now
        </Link>
        <TtButton
          variant={stop.done ? "signal" : "primary"}
          onClick={next}
          disabled={!stop.done}
          className="max-sm:flex-[2]"
        >
          Continue
          <span aria-hidden>→</span>
        </TtButton>
      </span>
    </div>
  );
}

function ForgeStop({ stop, search, next }: { stop: StartStop; search: Search; next: () => void }) {
  const { github, forgejo } = useYard();
  const created = github.apps.find((a) => a.forgeId === search.created);
  return (
    <>
      <StopHead
        stop={stop}
        note={
          // Moot once both are connected.
          github.apps.length && forgejo.connections.length
            ? undefined
            : "One is enough. You can add the other or more accounts later in Settings ▸ Connections."
        }
      />
      {search.error && (
        <Notice tone="bad" title="The GitHub App wasn't set up">
          {search.error === "expired"
            ? "The setup link expired or was already used. Start again below."
            : "GitHub didn't accept the setup code. Start again below."}
        </Notice>
      )}
      {created && created.installations.length === 0 && (
        <Notice tone="warn" title={`${created.name} is ready to install`}>
          Install it on {created.owner} and choose which repositories its runners serve. GitHub
          brings you back here.{" "}
          <a href={created.installUrl} className="font-semibold underline">
            Install on GitHub
          </a>
        </Notice>
      )}
      {/* Side by side once there's room for both, at the same height. */}
      <div className="grid grid-cols-1 gap-[18px] xl:grid-cols-2">
        <div className="flex min-w-0 flex-col [&>section]:flex-1">
          {github.apps.length > 0 ? (
            <Panel title="GitHub">
              {github.apps.map((app) => (
                <AppRows key={app.forgeId} app={app} />
              ))}
            </Panel>
          ) : (
            <CreateApp from="start" />
          )}
        </div>
        <div className="flex min-w-0 flex-col [&>section]:flex-1">
          {forgejo.connections.length > 0 ? (
            <Panel title="Forgejo">
              {forgejo.connections.map((conn) => (
                <ConnectionRows key={conn.forgeId} conn={conn} />
              ))}
            </Panel>
          ) : (
            <Connect />
          )}
        </div>
      </div>
      <ActionBar
        stop={stop}
        next={next}
        note={
          github.apps.length
            ? "Install the GitHub App on an account to continue."
            : "Connect GitHub or Forgejo to continue."
        }
      />
    </>
  );
}

function MachineStop({
  stop,
  machineId,
  onMachine,
  next,
}: {
  stop: StartStop;
  machineId?: string;
  onMachine: (id: string) => void;
  next: () => void;
}) {
  const view = useYard();
  // A machine added earlier that Runyard can't get into yet: carry on with its setup.
  const stuck = machineToConnect(view);
  const [adding, setAdding] = useState(!stop.done);
  const id = machineId ?? (stop.done ? undefined : stuck?.machine.id);
  if (!adding && !machineId) {
    const reachable = view.machines.filter((m) => m.connection.state === "connected");
    return (
      <>
        <StopHead stop={stop}>
          <TtButton onClick={() => setAdding(true)}>Add another machine</TtButton>
        </StopHead>
        <Panel title="Machines">
          <ul className="pb-1.5">
            {reachable.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-4 py-2 text-[13.5px]">
                <Icon name="machine" size={15} />
                <Link
                  to="/machines/$id"
                  params={{ id: m.id }}
                  className="font-semibold hover:underline"
                >
                  {m.name}
                </Link>
                <span className="truncate text-tt-ink-3">{m.sshTarget}</span>
              </li>
            ))}
          </ul>
        </Panel>
        <ActionBar stop={stop} next={next} />
      </>
    );
  }
  return (
    <>
      <AddMachine
        // A fresh ticket for a new machine; the same one while its setup goes on.
        key={id ? "machine" : "new"}
        machineId={id}
        onMachine={onMachine}
        onDone={next}
      />
      <ActionBar
        stop={stop}
        next={next}
        note="Continue once Runyard can reach a machine over SSH."
      />
    </>
  );
}

function PoolStop({ stop, next, back }: { stop: StartStop; next: () => void; back: () => void }) {
  const view = useYard();
  // Once the form is open it stays, through saving and each machine's review, until it finishes.
  const [building, setBuilding] = useState(!stop.done);
  if (building)
    return (
      <>
        <PoolForm
          onFinish={next}
          finishLabel="Continue"
          onCancel={stop.done ? () => setBuilding(false) : back}
        />
        <ActionBar stop={stop} next={next} note="Create a pool to continue." />
      </>
    );
  return (
    <>
      <StopHead stop={stop}>
        <TtButton onClick={() => setBuilding(true)}>Create another pool</TtButton>
      </StopHead>
      <Panel title="Pools">
        <ul className="pb-1.5">
          {view.pools.pools.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-4 py-2 text-[13.5px]">
              <Icon name="plan" size={15} />
              <Link to="/pools/$id" params={{ id: p.id }} className="font-semibold hover:underline">
                {p.name}
              </Link>
            </li>
          ))}
        </ul>
      </Panel>
      <ActionBar stop={stop} next={next} />
    </>
  );
}

function RunnersStop({ stop, next }: { stop: StartStop; next: () => void }) {
  const view = useYard();
  // Each machine with runners still to install, reviewed and run here.
  const waiting = [
    ...new Set(view.pools.desired.filter((d) => !runnerFor(view, d)).map((d) => d.machineId)),
  ]
    .map((id) => view.machines.find((m) => m.id === id))
    .filter((m) => m !== undefined);
  const pooled = view.machines.filter((m) => view.pools.desired.some((d) => d.machineId === m.id));
  return (
    <>
      <StopHead stop={stop} />
      {waiting.length === 0 && !stop.done && (
        <Panel>
          <p className="px-4 py-4 text-[13.5px] text-tt-ink-2">
            Create a pool first; its machines' changes appear here.
          </p>
        </Panel>
      )}
      {/* Once installed, each machine's runners, so it's clear what was registered and if it's up. */}
      {waiting.length === 0 &&
        stop.done &&
        pooled.map((m) => <MachineRunners key={m.id} m={m} title={`${m.name}: runners`} />)}
      {waiting.map((m) => (
        <MachineChanges
          key={m.id}
          m={m}
          admin
          anchor={null}
          title={`${m.name}: changes`}
          autoPrepare
        />
      ))}
      <ActionBar
        stop={stop}
        next={next}
        note="Run a machine's changes to install its runners, then continue."
      />
    </>
  );
}

function JobStop() {
  const view = useYard();
  const pools = view.pools.pools;
  const unpooled = unpooledAccounts(view);
  return (
    <>
      <div>
        <h2 className="text-[24px] leading-none font-extrabold [font-stretch:78%] lg:text-[28px]">
          Send your first job
        </h2>
        <p className="mt-1.5 max-w-[70ch] text-[14px] text-tt-ink-2">
          Point a workflow at your pool and push it. This step ticks off when a runner takes its
          first job.
        </p>
      </div>
      {/* A connected account no pool serves has no runners here: say so rather than leave a forge
          missing from the files above without a reason. */}
      {pools.length > 0 && unpooled.length > 0 && (
        <p className="max-w-[70ch] rounded-xl border border-tt-rule bg-tt-card px-4 py-3 text-[13.5px] text-tt-ink-2">
          {listOf(unpooled.map((a) => `${a.account} on ${a.where}`))}{" "}
          {unpooled.length === 1 ? "isn't" : "aren't"} in a pool yet, so{" "}
          {unpooled.length === 1 ? "its" : "their"} jobs have no runners here. Add{" "}
          {unpooled.length === 1 ? "it" : "them"} to{" "}
          {pools.length === 1 ? (
            <Link to="/pools/$id" params={{ id: pools[0]!.id }} className="font-semibold underline">
              {pools[0]!.name}
            </Link>
          ) : (
            <Link to="/pools" className="font-semibold underline">
              a pool
            </Link>
          )}{" "}
          or{" "}
          <Link to="/pools/new" className="font-semibold underline">
            create a pool
          </Link>{" "}
          for {unpooled.length === 1 ? "it" : "them"}.
        </p>
      )}
      {pools.length > 0 ? (
        pools.map((pool) => (
          <Panel key={pool.id}>
            <div className="px-4 pb-4 [&_section]:mt-3">
              <UseInWorkflow pool={pool} />
            </div>
          </Panel>
        ))
      ) : (
        <Panel>
          <p className="px-4 py-4 text-[13.5px] text-tt-ink-2">Create a pool first.</p>
        </Panel>
      )}
      <div className="sticky bottom-0 z-10 mt-auto flex flex-wrap items-center gap-3 rounded-xl border border-tt-rule bg-tt-card px-4 py-3 shadow-[0_-12px_24px_-16px_rgba(0,0,0,.45)]">
        <p className="min-w-0 flex-1 basis-60 text-[13.5px] text-tt-ink-2">
          Jobs show on the Board as they leave and arrive.
        </p>
        <Link to="/" className={`${ttButton.signal} max-sm:w-full`}>
          Go to the Board <span aria-hidden>→</span>
        </Link>
      </div>
    </>
  );
}

/** Every stop done: the yard is running, with anything this machine still needs. */
function Running() {
  const checks = useQuery(checksQuery);
  const problems = (checks.data ?? []).filter((c) => c.state === "warn" || c.state === "bad");
  return (
    <Panel>
      <div className="px-6 py-8 text-center">
        <span className="mx-auto flex size-16 items-center justify-center rounded-2xl bg-tt-ok-bg text-tt-ok-ink">
          <Icon name="check" size={30} />
        </span>
        <h2 className="mt-4 text-[26px] font-extrabold [font-stretch:85%]">Your yard is running</h2>
        <p className="mt-1.5 text-[14px] text-tt-ink-2">
          Jobs on your pools now show on the Board as they leave and arrive. Setup is put away for
          everyone; Machines, Pools and Settings have the rest.
        </p>
        {problems.length > 0 && (
          <div className="mx-auto mt-5 max-w-[520px] rounded-lg bg-tt-warn-bg px-4 py-3 text-left text-[13px] text-tt-warn-ink">
            <p className="font-bold">
              This machine still needs: {problems.map((p) => p.title).join(", ")}
            </p>
            <Link
              to="/settings/host"
              hash="host"
              className="mt-1 inline-block font-semibold underline"
            >
              See the fixes
            </Link>
          </div>
        )}
        <div className="mt-6 flex justify-center gap-2">
          <Link to="/" className={ttButton.primary}>
            Go to the Board
          </Link>
          {!problems.length && (
            <Link to="/boat" className={ttButton.secondary}>
              Connect boat.dev · optional
            </Link>
          )}
        </div>
      </div>
    </Panel>
  );
}
