# Oogly Boogly

[![CI](https://img.shields.io/github/actions/workflow/status/madisonewebb/ooglyboogly/ci.yaml?branch=develop&label=CI)](https://github.com/madisonewebb/ooglyboogly/actions/workflows/ci.yaml?query=branch%3Adevelop)
[![Staging](https://img.shields.io/github/actions/workflow/status/madisonewebb/ooglyboogly/deploy.yml?branch=develop&label=staging)](https://github.com/madisonewebb/ooglyboogly/actions/workflows/deploy.yml?query=branch%3Adevelop)
[![Production](https://img.shields.io/github/actions/workflow/status/madisonewebb/ooglyboogly/deploy.yml?branch=main&label=production)](https://github.com/madisonewebb/ooglyboogly/actions/workflows/deploy.yml?query=branch%3Amain)
[![Release](https://img.shields.io/github/v/release/madisonewebb/ooglyboogly?sort=semver)](https://github.com/madisonewebb/ooglyboogly/releases/latest)
[![License: MIT](https://img.shields.io/github/license/madisonewebb/ooglyboogly)](LICENSE)

A private five-dice game for the family, named for what Madi's grandma says when someone is one
die away from a Yatzy. It's played as a Discord Activity. Each player fills 1 to 5
scorecards at once. The server rolls every die (`crypto.randomInt`), and clients only send
intents.

> Status: playable. The whole game works (scorecards, coins, the shop, super powers, reactions and
> nudges); the sections below say how each part works.

## Quick start

Requires Node (see `.nvmrc`), [pnpm](https://pnpm.io) (version pinned in `package.json`), and
[Task](https://taskfile.dev).

```sh
task install       # pnpm install for the whole workspace
task setup-hooks   # pre-commit runs `task lint` before each commit
task dev           # Tilt + docker-compose: server :8080, client :5173, live reload
```

Locally there's no Discord: open <http://localhost:5173/?table=test> in two browsers and sit down
with a name (`GUEST_LOGIN=true`, never set in staging or prod). The same `?table=` puts you at the
same table.

The dice lab, <http://localhost:5173/?lab>, plays any roll on its own without a server: type the
values (`6,6,6,6,6` for a Yatzy), click dice to hold them, and roll as often as you like. It only
exists on the dev server, or in a build made with `VITE_LAB=1`.

| Task             | Does                                                    |
| ---------------- | ------------------------------------------------------- |
| `task lint`      | ESLint and Prettier check                               |
| `task format`    | Auto-fix lint and formatting                            |
| `task typecheck` | `tsc` across all packages                               |
| `task test`      | Vitest, with coverage floors on the rules and server    |
| `task build`     | Production build of client and server                   |
| `task e2e`       | Playwright (Chromium) against the build                 |
| `task smoke`     | Post-deploy check: `/health` SHA, then a game WebSocket |
| `task manifests` | Render the kustomize overlays                           |
| `task tumbles`   | Re-record the dice tumbles with Rapier (deterministic)  |

`task tumbles` prints how many attempts it kept, how long the dice take to settle and where they
land; `TUNE='{"gravity":-90}' task tumbles` tries other physics settings.

## Layout

```
apps/server      Node + Colyseus: /health, game rooms, serves the built client
apps/web         React + Vite client
packages/rules   Pure rules reducer: scoring, turns and payouts (no randomness)
packages/shared  Brand name, protocol names, shared types
e2e/             Playwright tests and the deploy smoke test
docker/          The single production image (server + client), uid/gid 1000
manifests/       kustomize base + staging/prod overlays
```

Fair dice: ESLint bans `Math.random` in `apps/server` and `packages/rules`.

## Stalled games

Once a game starts, a seat stays held for its player, so someone who closes Discord can block
everyone in Take turns. Any player can nudge whoever is up after 30 seconds. The host can do more:
**Skip** the turn of the player who is up (shown once they are away, or as idle as a nudge
requires), which ends their turn without scoring and moves on, and their boxes stay open for later;
or **End game** (a quiet link under the dice, with a second tap to confirm), which finishes the game
with the scores as they stand and pays no coins. Both are ordinary moves in the move log (`skip`
and `end` in `packages/rules`), so they replay like any other, and the server only accepts them
from the host (`MSG_SKIP`, `MSG_END`).

## Coins

Players earn coins by finishing games, and more by winning. The server pays once, when the last
move of a game lands; clients only display it. Amounts are for a 3-card game and scale with the
card count (cards ÷ 3, to the nearest coin), so a 1-card game pays a third and a 5-card game
five thirds.

| Event (3 cards)                     | Coins               |
| ----------------------------------- | ------------------- |
| Finish a game                       | 10                  |
| Win (a tie splits it, rounded down) | +10                 |
| Score a Yatzy (once per game)       | +3                  |
| A game played alone, finished       | 1, and nothing else |

Only finished games pay, to seated players only. A game the host ends early pays nothing, to
anyone: it is flagged `abandoned`, and `computePayouts` returns no rows for it. Guests earn coins only where `GUEST_LOGIN` is on
(local dev and e2e). Coins are recorded in the `wallets` and `payouts` tables of the game database
(`apps/server/src/db.ts`); the amounts live in `packages/rules/src/payout.ts`. The balance table is
`wallets`, not `players`: an earlier version of coins was reverted and may have left a differently
shaped `players` table in some databases.

## Shop

Coins are spent in the shop, opened from the lobby with **Open the shop**. The lobby and the shop
both show your balance. Prices are fixed (`packages/shared/src/catalog.ts`): skins, brews and
celebrations cost 40 / 100 / 300 coins (common, spooky, legendary), so a
common item takes about three games with one win.

- **Buying** takes two taps (Buy, then confirm). The server prices every purchase from the catalog
  and does it in one database transaction, so a retry or a double tap never charges twice and the
  balance never goes below zero. Items marked `available: false` show as "coming soon" and cannot
  be bought.
- **Wearing**: one item per slot (dice skin, brew, celebration); an empty slot is the default
  look. What a player wears is in `Seat.equipped`, which everyone at the table sees. It can only be
  changed in the lobby, before the game starts.
- **Inventory**: **Open your inventory** in the lobby (or **Your things** in the shop) lists only what
  you own: what you have on in each slot, with a Take off button, every owned skin, brew,
  celebration and sticker pack with Wear it or Take off, and the super powers you hold. It reads
  the same private `wallet` message as the shop (`apps/web/src/shop/Inventory.tsx`).
- **Goal pin**: pin one item you cannot afford yet to see a progress bar toward it in the lobby.
  It is stored on the server, so it follows you across devices.
- **Sticker packs** (`packages/shared/src/packs.ts`): four packs of three stickers each, at the common
  price. Owning one unlocks its stickers in the reaction picker. `PACKS_FOR_SALE` switches them in
  or out of the shop. The art is `apps/web/src/art/stickers/packs/`, and the Cat Parade strip is
  `apps/web/src/art/celebrations/catParade/`. To add or redo art, follow
  `docs/specs/shop-art-prompts.md`, drop the pictures in `art-inbox/` (not committed) and run
  `node import-art.mjs` in `e2e/`: it cuts out the flat background and fits each picture.
- **Picture dice**: some dice skins wear a picture (`apps/web/src/art/dice/`), one square cut from a
  sample sheet by the same tool. The prompt and steps are at the end of
  `docs/specs/shop-art-prompts.md`.
- **Shop pictures**: each dice skin and brew has a rendered picture in `apps/web/src/art/shop/`.
  After adding or changing one, run `e2e/shop-pictures.mjs` (the steps are at the top of the file).
- **Guests** can shop only where `GUEST_LOGIN` is on (local dev and e2e).

The shop talks to the table room with `buy`, `equip` and `goal` messages and hears back a private
`wallet` message. Purchases are recorded in the `inventory` table, what is worn in `equipped` and
the goal in `goals` (`apps/server/src/db.ts`). The screens are in `apps/web/src/shop/`.

## Saved games

A started game is saved as it is played, so a deploy, a pod restart or a node reboot no longer
drops everyone into an empty lobby (and does not cost them the payout, which is only paid when
a game finishes). The server writes the game's setup, its seats and host, and then every
accepted move to the `games` and `game_moves` tables (`apps/server/src/db.ts`), keyed by the
Discord `instanceId`. Nothing is saved before the host starts, and spectators are not saved.

- **Resuming**: the first player to open the table after a restart brings the game back, with
  the same `gameId`, so a payout still lands once. Every seat shows as away until its player
  returns; players reclaim their seat by Discord user id, and anyone else who arrives is a
  spectator, exactly as after a dropped connection.
- **Resume window**: a game not played for 7 days (`RESUME_WINDOW_MS`, in
  `apps/server/src/rooms/persistence.ts`) is not resumed and is deleted. This also applies when a
  table closed because it sat empty for 15 minutes: coming back within the window resumes it.
- **Finished games**, including one the host ended early, are deleted, not resumed: after a
  restart you see a fresh lobby. A saved game that cannot be replayed (damaged rows, a move the
  rules refuse) is logged, deleted and replaced by a fresh lobby.
- A resumed game restarts its idle clocks, so nudges and skips count from the restart, not from
  the last move.
- **Guests** (a new random id on every login, local dev and e2e only) cannot reclaim a seat after
  a restart, so a game with only guests in it is not saved at all.
- A database failure never interrupts play: it is logged, and the next move saves the whole game
  again.

### Database versions

The schema is an ordered list of migrations in `apps/server/src/db.ts`. `PRAGMA user_version`
holds how many have run; on start the server runs the rest, each in its own transaction that also
raises the version, so a failing step changes nothing. Add new tables or columns as a new
migration at the end; never edit one that has shipped. The first migration is the schema from
before versions existed (all `IF NOT EXISTS`), so a database from an older build, with
`user_version` 0, adopts it with its data untouched. A database that is ahead of the code
(after rolling back a deploy) is left alone.

## Branches and releases

- Feature branches open PRs into `develop`. `main` only receives merges from `develop`.
- Conventional commits (`feat:`, `fix:`, `ci:`, `chore:` …). release-please on `main` opens the
  release PR, bumps the version and writes `CHANGELOG.md`.
- After a release lands on `main`, `back-merge.yml` opens a `back-merge/main-<sha>` → `develop`
  PR so the branches don't drift. Merge it with a merge commit, not squash.
- Dependabot opens weekly PRs (npm, GitHub Actions, Docker) against `develop`.

## Deployment (GitOps)

| Branch    | Environment | Namespace             | URL                                            |
| --------- | ----------- | --------------------- | ---------------------------------------------- |
| `develop` | staging     | `ooglyboogly-staging` | https://ooglyboogly-staging.castillocurios.com |
| `main`    | prod        | `ooglyboogly`         | https://ooglyboogly.castillocurios.com         |

On every push to `develop` or `main`, `.github/workflows/deploy.yml`:

1. Waits for the CI workflow (`ci.yaml`) to finish on the same commit (the `gate` job) and stops
   if it did not succeed.
2. Builds `ghcr.io/madisonewebb/ooglyboogly:<sha>` (linux/amd64) with the registry build cache.
3. Commits that tag to the private `home-lab` repo, in
   `argocd/applications/ooglyboogly-staging.yaml` or `ooglyboogly.yaml`
   (`spec.source.kustomize.images`). CI never commits to this repo.
4. ArgoCD syncs the overlay from this repo (public, over HTTPS) with that image.
5. Polls `/health` until it reports the new SHA (10-minute limit), then joins a game room over
   WebSocket.

Deploy and CI both start on the push, and neither branch is protected, so the gate is what keeps a
red commit from shipping. `scripts/wait-for-ci.sh` polls with `gh` for up to 5 minutes for the CI
run to appear and up to 22 more for it to finish. It fails the deploy if CI failed, timed out or
was cancelled; a newer push cancels the older commit's CI run, so a superseded commit is skipped.
After a flaky CI run passes on re-run, re-run the failed Deploy job too. The script is tested
against a stub `gh` (`scripts/wait-for-ci.test.sh`, run by `task test`).

The client is built with the commit SHA and the server reports its own in every snapshot, so an
open client reloads once when a deploy ships a different build, even when the package version did
not change. A client built without `GIT_SHA` (local dev, e2e) never reloads.

The pod is pinned to `k3s-control-plane`. Its SQLite volume (`local-path`, 1Gi) is annotated so
ArgoCD never prunes or deletes it.

### Required GitHub secrets

| Secret           | What                                                                  |
| ---------------- | --------------------------------------------------------------------- |
| `HOME_LAB_TOKEN` | Fine-grained PAT, Contents read/write on `madisonewebb/home-lab` only |

The image is pushed with the workflow's `GITHUB_TOKEN`. The GHCR package must be public.

### Configured outside Git

Nginx Proxy Manager proxy hosts (both with Websockets Support on and a Let's Encrypt cert):

| Host                                     | Forward to                                                    |
| ---------------------------------------- | ------------------------------------------------------------- |
| `ooglyboogly.castillocurios.com`         | `http://ooglyboogly.ooglyboogly.svc.cluster.local:80`         |
| `ooglyboogly-staging.castillocurios.com` | `http://ooglyboogly.ooglyboogly-staging.svc.cluster.local:80` |

Advanced config on both, so idle game connections stay open:

```nginx
proxy_read_timeout 3600s;
proxy_send_timeout 3600s;
```

DNS: A records for `ooglyboogly` and `ooglyboogly-staging` at Namecheap.

## Renaming

The name and domain are each set in one place. In the cluster everything is `ooglyboogly`: the
namespaces (`ooglyboogly`, `ooglyboogly-staging`), the deployment, service, volume, config maps
and secrets. The older slug `rollhouse` stays where renaming would mean moving data or breaking
links: the `@rollhouse/*` packages, the container image, the database file, the NAS backup
folders and SFTP user, and the GitHub repo.

| What                 | Where                                              |
| -------------------- | -------------------------------------------------- |
| Brand name           | `packages/shared/src/brand.ts`                     |
| Public URL (per env) | `manifests/overlays/<env>/config.env` (`BASE_URL`) |
| Proxy hosts, DNS     | Nginx Proxy Manager and Namecheap (see above)      |
| Discord URL mapping  | Discord Developer Portal (see Discord below)       |

## Discord

Each environment has its own Discord app, owned by a Developer Team: **Oogly Boogly** (prod) and
**Oogly Boogly Dev** (staging). Until the Activity is released, only team members can launch it, so family
players join the team as read-only members (Discord requires 2FA for that). Every player also
needs **Developer Mode** on (User Settings → Advanced) to see the unreleased Activity in the App
Launcher.

Per app, in the [Developer Portal](https://discord.com/developers/applications):

- **Installation:** User Install and Guild Install.
- **OAuth2 → Redirects:** `https://127.0.0.1` (a placeholder; Activities don't redirect).
- **Activities → Settings:** Enable Activities.
- **Activities → URL Mappings** (required before Activities can be enabled): `/discord-cdn` → `cdn.discordapp.com` (avatars), then `/` → the
  environment's host (`ooglyboogly-staging.castillocurios.com` or `ooglyboogly.castillocurios.com`).
  Everything else (page, `/api`, the game WebSocket) is same-origin under `/`.

The client ID is public and lives in `manifests/overlays/<env>/config.env` (`DISCORD_CLIENT_ID`).
The client secret is sealed into `manifests/overlays/<env>/app-sealedsecret.yaml` next to
`SESSION_SECRET`. To set or rotate it, run this from the repo root. It asks for the secret without
echoing it, so it never lands in your shell history or on disk:

```sh
scripts/seal-discord-secret.sh staging   # or prod
```

## Secrets

This repo is public. Never commit tokens, kubeconfigs, `.env` files or Discord secrets. Runtime
secrets are committed only as Sealed Secrets, which only the cluster can decrypt.

## Backups

Litestream 0.5.18 runs as a native sidecar and copies every change to `/data/rollhouse.db` to
castillo-nas over SFTP within about a second, keeping 14 days (`manifests/base/litestream.yml`).
An init container restores from the NAS when the volume has no database and a backup exists.

| Environment | Replica on the NAS                        |
| ----------- | ----------------------------------------- |
| staging     | `/volume1/backups/rollhouse/data/staging` |
| prod        | `/volume1/backups/rollhouse/data/prod`    |

The SSH private key is committed only as a SealedSecret per namespace
(`manifests/overlays/<env>/litestream-sealedsecret.yaml`). The NAS host key is pinned in
`litestream.yml`. It has to be the ECDSA key, because Litestream's SSH client always negotiates
ECDSA first.

### NAS side (set up by hand, outside Git)

- System user `rollhouse-backup` (UID below 1000, so it can't collide with UGOS users), shell
  `nologin`, no password.
- `/volume1/backups/rollhouse` is owned by root (the chroot), and `data/{prod,staging}` is owned by
  the user.
- `/etc/ssh/rollhouse-backup/authorized_keys`: the key, limited to `from="10.0.0.3,10.42.0.0/16"`
  with `restrict`.
- `/etc/ssh/sshd_config.d/rollhouse-sftp.conf`: `Match User rollhouse-backup` → chroot,
  `ForceCommand internal-sftp`, no passwords or forwarding.

**UGOS may delete that drop-in when SSH settings change in its UI.** If that happens, the
`litestream` container logs SFTP errors and backups stop; the live database is unaffected. Restore
the file and run `systemctl reload ssh`.

### Rotating the key

Generate a new ed25519 key and put the public half in `authorized_keys`. Then re-seal it for both
namespaces:

```sh
kubectl create secret generic ooglyboogly-litestream -n <namespace> \
  --from-file=id_ed25519=<key> --dry-run=client -o yaml \
  | kubeseal --kubeconfig /etc/rancher/k3s/k3s.yaml \
      --controller-namespace kube-system --controller-name sealed-secrets-controller \
      --format yaml > manifests/overlays/<env>/litestream-sealedsecret.yaml
```

## License

[MIT](LICENSE)
