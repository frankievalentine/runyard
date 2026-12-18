# Running Runyard

## As a service

`runyard service install` keeps Runyard running as your user, which it needs for your SSH keys
and `~/.ssh/config`:

| System  | How                                                                    | Starts          |
| ------- | ---------------------------------------------------------------------- | --------------- |
| Linux   | `/etc/systemd/system/runyard.service` with `User=` you (asks for sudo) | At boot         |
| macOS   | `~/Library/LaunchAgents/dev.runyard.plist`                             | When you log in |
| Windows | A `Runyard` scheduled task, without a stored password                  | When you log on |

`RUNYARD_*` settings in your environment carry into the service, except `RUNYARD_SECRET_KEY`:
service definitions are readable by other users, so use `RUNYARD_SECRET_KEY_FILE`. Add
`--dry-run` to see what would change. `runyard service status` shows whether it's running, and
`runyard service uninstall` removes the service but keeps Runyard's data.

On Linux, let your user fetch tailnet certificates with `sudo tailscale set --operator=$USER`.

### Logs

- **Linux:** `journalctl -u runyard`.
- **macOS and Windows:** `runyard.log` in the data directory (see
  [Configuration](reference.md#configuration)).

A fresh install's setup code is there too; `runyard setup-code` shows the current one until the
first admin is created.

## Upgrading

**Settings ▸ This host ▸ Version** shows which Runyard runs and, once a day, asks GitHub for the
latest release. Admins can turn the daily check off there, and **Check now** checks whenever they
like. What it offers when there's a newer release depends on how Runyard runs:

- **As a service:** an admin clicks **Update** and confirms the two versions. Runyard downloads
  the release's binary for this host from GitHub and checks it against the release's
  `SHA256SUMS`, as the installer does. The download must then run, and open a copy of the
  database. Only then does Runyard replace its own binary and restart, through launchd, systemd
  or its scheduled task. The card shows each step, and the dashboard reconnects on its own once
  Runyard is back. If anything fails, the card says why and the version that was running stays.
- **In Docker, from a checkout or started in a terminal:** the card gives the command to run on
  the host.

Updating from the dashboard never uses sudo. It refuses, and shows the command instead, when
your user can't write where the binary is or the service manager wouldn't start Runyard again.
It also refuses while a review's changes are running on a machine. Runners and their jobs aren't
affected: they run on the machines. The Version card names who last updated Runyard, and from
which version.

By hand: run the installer again, then `runyard service install`, which restarts the service on
the new version. The installer takes the latest release; set `RUNYARD_VERSION` to install a
particular one. Open dashboard tabs say when the server is serving a newer dashboard than they
loaded.

### Going back

An update from the dashboard keeps what it replaced: the previous binary as `runyard.previous`
beside `runyard`, and the database as it was as `runyard.db.before-update` in the data directory
(see [Configuration](reference.md#configuration)). Each update replaces the pair from the one
before. Runyard doesn't go back on its own once the new version has started.

To go back on macOS or Linux, in the folder that holds `runyard`:

```sh
./runyard service uninstall   # stops Runyard; its data stays
mv runyard.previous runyard
```

An older Runyard refuses a database a newer one has changed, and says so in its log. If the
update changed it, put the kept database back too, in the data directory. Anything recorded
since the update is lost:

```sh
mkdir after-update && mv runyard.db runyard.db-wal runyard.db-shm after-update/
cp runyard.db.before-update runyard.db
```

Then `./runyard service install` starts the previous version. On Windows the steps are the same
with `runyard.exe` and `runyard.previous.exe`. An update done by hand keeps neither file: set
`RUNYARD_VERSION` to the earlier release and run the installer.

## Docker

This runs the Runyard host (the dashboard and control plane) in a container, in place of the
installer. It doesn't run CI jobs: runner machines are still separate machines Runyard reaches
over SSH, added from the dashboard as usual.

`docker/compose.yaml` runs Runyard beside the official Tailscale container. Runyard shares that
container's network and serves HTTPS only on your tailnet, at
`https://<RUNYARD_HOSTNAME>.<tailnet>.ts.net:7443/`. You need MagicDNS and HTTPS Certificates
turned on for your tailnet, and a Tailscale auth key (Tailscale's admin console, **Settings ▸
Keys**). The key is used once, so it doesn't need to be reusable. Leave **Ephemeral** off, or
Runyard leaves your tailnet whenever its container stops, and turn on **Pre-approved** if your
tailnet requires device approval.

```sh
cp docker/.env.example docker/.env                 # set TS_AUTHKEY and RUNYARD_HOSTNAME
openssl rand -base64 32 > docker/runyard.key && chmod 600 docker/runyard.key
docker compose -f docker/compose.yaml up -d
docker compose -f docker/compose.yaml logs runyard # the setup code
```

`docker compose -f docker/compose.yaml exec runyard runyard setup-code` shows the code again.

The compose file pulls `ghcr.io/frankievalentine/runyard` (for amd64 and arm64): `latest`, or
the version `RUNYARD_VERSION` names in `docker/.env`. To run a build of your own instead, such as
changes not released yet, make a local release with [Vite+](https://viteplus.dev) and
[Bun](https://bun.sh):

```sh
vp run release
docker compose -f docker/compose.yaml -f docker/compose.build.yaml up -d --build
```

- **Health:** `docker compose -f docker/compose.yaml ps` shows Runyard as healthy once it
  answers on `/api/health`.
- **Logs:** `docker compose -f docker/compose.yaml logs runyard`.
- **Upgrading:** set `RUNYARD_VERSION` in `docker/.env` to the new version (or leave `latest`),
  then `docker compose -f docker/compose.yaml pull` and `up -d`. Runyard updates its database
  when it starts.
- **Backups:** the `runyard-data` volume holds the database, Runyard's SSH key and its known
  hosts. Keep a copy of `docker/runyard.key` somewhere else: it decrypts the stored credentials,
  and a backup is only safe while the two are apart.
- **SSH:** Runyard's own key lives in the volume, so machines set up from the dashboard need
  nothing mounted. Your `~/.ssh` (or `RUNYARD_SSH_DIR`) is mounted read-only too, for machines you
  already reach with your own keys.
- **Webhooks:** make the listener public through the Tailscale container with
  `docker compose -f docker/compose.yaml exec tailscale tailscale funnel --bg
  http://127.0.0.1:7444`, then follow [Webhooks](forges.md#webhooks) from step 3.
- The container runs as root, because getting a certificate through the Tailscale container needs
  it.

## Over Tailscale

With Tailscale on the Runyard host, Runyard serves HTTPS on its tailnet address with a certificate
from `tailscale cert`, renewed on its own. No `tailscale serve` setup is needed. Your tailnet needs
**MagicDNS** and **HTTPS Certificates** turned on in the Tailscale admin console. Until they are,
or while Tailscale is down, Runyard serves on `127.0.0.1` only and says why.

## Without Tailscale

Runyard runs without Tailscale, serving the dashboard at `http://127.0.0.1:7420` on the Runyard
host only. Pools, reviews, runners, jobs and forges work the same. You lose:

- **The setup command.** It's offered only over HTTPS. Connect each machine with the by-hand
  steps on its page instead: authorize Runyard's key, then **Read host key** and **Trust this
  key**.
- **Picking machines from your tailnet.** Enter each SSH target, such as `runner@10.0.0.5`.
- **Signing in by Tailscale login.** Sign in with a username and password, or a passkey.
- **The offline alert** and the Tailscale rows in Diagnostics. SSH failures are still recorded.

To use the dashboard from another device:

- **An SSH tunnel:** `ssh -L 7420:127.0.0.1:7420 <runyard-host>`, then open
  `http://localhost:7420`.
- **A reverse proxy that serves HTTPS,** such as Caddy or nginx on the Runyard host, forwarding
  to `127.0.0.1:7420`. Set `RUNYARD_ORIGIN` to its address (`https://runyard.example.com`), and
  the setup command works again for machines that can reach that address.

Don't serve the dashboard on your network with `RUNYARD_HOST=0.0.0.0` alone: it's plain HTTP, so
passwords and sign-ins travel unencrypted. The Docker compose file needs Tailscale; without it,
install Runyard directly.

## Users and passkeys

On your tailnet, Runyard knows who's connecting from their Tailscale login. People whose login
you add under **Settings ▸ Users** are signed in automatically, as an admin or a viewer. **Sign
out** sets that aside in the browser you use it in; the sign-in screen then offers **Continue
as** your login, or a password.

On `127.0.0.1`, people sign in with a username and password, and can add passkeys under
**Settings ▸ Account**. Passkeys need HTTPS or `localhost`, and work only on the address they
were added from.

## Uninstalling

Take things down in this order, so nothing stays registered where Runyard can no longer reach
it:

1. **Machines.** On each machine's page, click **Remove** and confirm. Runyard takes the machine
   out of every pool, removes its runners, then removes the machine. With **Also clean up**,
   Runyard deletes its runner folder and its key on the machine as it goes. On a machine set up
   with the fresh-machine command, run the root command shown afterwards to delete the `runyard`
   account. A machine that isn't connected keeps its runners until it is.
2. **Machines Runyard can't reach.** The Remove dialog shows a teardown command to run on the
   machine. It deletes Runyard's runner folder and its key from `authorized_keys`; with
   `--prepared`, run as root, it also removes the `runyard` account, its sudoers file and
   lingering. It refuses while a runner there is still configured. Tools a pool installed stay.
3. **Connections.** Remove each GitHub App and Forgejo connection under **Settings ▸
   Connections**, then delete the GitHub App in its settings on GitHub and revoke the Forgejo
   token. **Disconnect** boat.dev and delete its API key. If you made webhooks public with
   Funnel, run `tailscale funnel reset`; it turns off every Serve and Funnel setting on that
   machine.
4. **Runyard itself.** `runyard uninstall` stops and removes the service and the binary;
   `--purge` also deletes the data directory (the database, Runyard's SSH key and known hosts, and
   a generated secret key). While Runyard still has machines or connections, it refuses and lists
   each one with what to do, and the dashboard's address. `--force` uninstalls anyway and lists
   what stays behind. `--dry-run` shows every step. With Docker, run
   `docker compose -f docker/compose.yaml down -v`.
