import { useSuspenseQuery } from "@tanstack/react-query";
import { useJobsSeen } from "./calendar.ts";
import { sessionQuery } from "./queries.ts";
import { startStops } from "./setup.ts";
import { useYard } from "./yard.ts";

/**
 * Whether setup is over for everyone: a job has run here. The server keeps that once it sees a
 * job; the job history covers the moments before the session is read again.
 */
export function useSetupOver(): boolean {
  const jobsSeen = useJobsSeen();
  const { data: session } = useSuspenseQuery(sessionQuery);
  return session.setupOver || jobsSeen;
}

/**
 * Setup still to do, for the sidebar's Finish setup link: how many stops are done and the next
 * one's name. Null for viewers, once a job has run, or when the admin hid the link.
 */
export function useSetupLeft(): { done: number; total: number; next: string } | null {
  const view = useYard();
  const jobsSeen = useJobsSeen();
  const over = useSetupOver();
  const { data: session } = useSuspenseQuery(sessionQuery);
  if (session.user?.role !== "admin" || session.setupDismissed || over) return null;
  const { stops, current, finished } = startStops(view, jobsSeen);
  if (finished) return null;
  return {
    done: stops.filter((s) => s.done).length,
    total: stops.length,
    next: stops[current]!.label,
  };
}
