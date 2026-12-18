import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { NARROW, useMediaQuery } from "../../lib/media.ts";
import { sessionQuery } from "../../lib/queries.ts";
import { AccessTokens } from "../AccessTokens.tsx";
import { Icon } from "../icons.tsx";
import { SetupSummary } from "../SetupChecklist.tsx";
import { PageHead, Panel } from "../tt.tsx";
import { AccountPanel, SignOutButton } from "./AccountPanel.tsx";
import { BoatPanel, ConnectionsPanel, HostPanel } from "./ConnectionsPanels.tsx";
import { InstallPanel } from "./InstallPanel.tsx";
import { SIcon } from "./parts.tsx";
import { UsersPanel } from "./UsersPanel.tsx";
import { VersionPanel } from "./VersionPanel.tsx";

export type SettingsSection = "account" | "connections" | "host" | "users";

/** Settings' sections, in order: yours, then what Runyard connects to, its host, and its people. */
export const SETTINGS_SECTIONS: readonly {
  key: SettingsSection;
  to: `/settings/${SettingsSection}`;
  label: string;
  detail: string;
  icon: ReactNode;
  admin: boolean;
}[] = [
  {
    key: "account",
    to: "/settings/account",
    label: "Account",
    detail: "Sign-in, theme, access tokens and the app",
    icon: <SIcon name="user" />,
    admin: false,
  },
  {
    key: "connections",
    to: "/settings/connections",
    label: "Connections",
    detail: "GitHub, Forgejo and boat.dev",
    icon: <SIcon name="link" />,
    admin: true,
  },
  {
    key: "host",
    to: "/settings/host",
    label: "This host",
    detail: "Its checks, Runyard's version and setup",
    icon: <Icon name="server" size={18} />,
    admin: true,
  },
  {
    key: "users",
    to: "/settings/users",
    label: "Users",
    detail: "Who can sign in, and their roles",
    icon: <Icon name="users" size={18} />,
    admin: true,
  },
];

/**
 * Panels that moved out of Account when Settings split into sections, by the #id older links
 * use, so /settings/account#host still lands on the host's checks.
 */
const MOVED: Record<string, SettingsSection> = {
  forges: "connections",
  connections: "connections",
  boat: "connections",
  host: "host",
  version: "host",
  "getting-started": "host",
  users: "users",
};

/** Each section's panels; a viewer's Account also has the version, since it has no host section. */
function panels(section: SettingsSection, admin: boolean): ReactNode[] {
  switch (section) {
    case "account":
      return admin
        ? [
            <AccountPanel key="account" />,
            <AccessTokens key="tokens" admin />,
            <InstallPanel key="install" />,
          ]
        : [
            <AccountPanel key="account" />,
            <AccessTokens key="tokens" admin={false} />,
            <VersionPanel key="version" />,
            <InstallPanel key="install" />,
          ];
    case "connections":
      return [<ConnectionsPanel key="forges" />, <BoatPanel key="boat" />];
    case "host":
      return [
        <SetupSummary key="setup" />,
        <HostPanel key="host" />,
        <VersionPanel key="version" />,
      ];
    case "users":
      return [<UsersPanel key="users" />];
  }
}

/**
 * Settings, one section at a time. On desktop an admin picks the section from tabs under the title;
 * on phones and tablets /settings lists the sections and each opens as its own page. Viewers
 * have only Account, so they get it without a list. A link's #panel scrolls to that panel, as the
 * Board's notices do with #host.
 */
export function SettingsPage({ section }: { section: SettingsSection }) {
  const { data: session } = useSuspenseQuery(sessionQuery);
  const admin = session.user?.role === "admin";
  const narrow = useMediaQuery(NARROW);
  const navigate = useNavigate();
  const here = SETTINGS_SECTIONS.find((s) => s.key === section)!;
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (!target) return;
    const moved = MOVED[target];
    if (admin && moved && moved !== section) {
      void navigate({ to: `/settings/${moved}`, hash: target, replace: true });
      return;
    }
    document.getElementById(target)?.scrollIntoView({ block: "start" });
  }, [admin, section, navigate]);

  const content = (
    <div className="flex min-w-0 flex-col gap-3 lg:gap-[18px]">{panels(section, admin)}</div>
  );

  if (narrow)
    return (
      <div>
        <PageHead
          title={admin ? here.label : "Settings"}
          // Phones and tablets reach a section from the list of them.
          back={admin ? { to: "/settings", label: "Settings" } : undefined}
          actions={section === "account" ? <SignOutButton /> : undefined}
        />
        {content}
      </div>
    );

  return (
    <div>
      <PageHead title="Settings" actions={<SignOutButton />} />
      <div className="flex max-w-[760px] flex-col gap-[18px]">
        {/* Viewers have only Account, so no tabs. */}
        {admin && <SectionTabs current={section} />}
        {content}
      </div>
    </div>
  );
}

/**
 * Desktop: Settings' sections as tabs under its title, drawn like the Jobs page's tabs. Each is
 * a link to its section's own address.
 */
function SectionTabs({ current }: { current: SettingsSection }) {
  return (
    <nav aria-label="Settings sections" className="flex items-end border-b-2 border-tt-ink">
      {SETTINGS_SECTIONS.map((s) => {
        const on = s.key === current;
        return (
          <Link
            key={s.key}
            to={s.to}
            aria-current={on ? "page" : undefined}
            className={`inline-flex flex-none items-center rounded-t-md px-4 py-2.5 text-[15px] font-bold whitespace-nowrap ${
              on ? "bg-tt-inv text-tt-on-inv" : "text-tt-ink-2 hover:bg-tt-rule hover:text-tt-ink"
            }`}
          >
            {s.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Phones and tablets: Settings' sections as a list, each opening its own page. */
export function SettingsList() {
  // Widened past a tablet, the list beside each section takes over.
  const narrow = useMediaQuery(NARROW);
  if (!narrow) return <Navigate to="/settings/account" replace />;
  return (
    <div>
      <PageHead title="Settings" actions={<SignOutButton />} />
      <Panel>
        <nav aria-label="Settings sections">
          {SETTINGS_SECTIONS.map((s) => (
            <Link
              key={s.key}
              to={s.to}
              className="flex w-full items-center gap-3 border-t border-tt-rule p-3.5 first:border-t-0 hover:bg-tt-hover"
            >
              <span className="text-tt-ink-2">{s.icon}</span>
              <span className="min-w-0 flex-1">
                <b className="block font-bold">{s.label}</b>
                <small className="block truncate text-[12.5px] text-tt-ink-3">{s.detail}</small>
              </span>
              <span className="text-tt-ink-3">
                <Icon name="chevron" size={12} />
              </span>
            </Link>
          ))}
        </nav>
      </Panel>
    </div>
  );
}
