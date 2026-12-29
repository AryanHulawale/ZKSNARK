# Running a QueryGuard server

For whoever looks after a server that people rely on. To try QueryGuard on a laptop, the
[README](../README.md) is enough. Vercel is in [website.md](website.md#14-put-it-on-vercel).

1. [What you need](#1-what-you-need)
2. [Start it with Docker](#2-start-it-with-docker)
3. [Start it without Docker](#3-start-it-without-docker)
4. [Settings](#4-settings)
5. [Backups](#5-backups)
6. [The keys that must not get lost](#6-the-keys-that-must-not-get-lost)
7. [Watch it](#7-watch-it)
8. [How much it can carry](#8-how-much-it-can-carry)
9. [Updates](#9-updates)
10. [Before real people use it](#10-before-real-people-use-it)

## 1. What you need

- A computer that is always on, with 1 GB of memory and a few GB of disk. One server is one
  process with one database file. Two servers can't share it.
- A name that leads to it, and **HTTPS**. Phones and browsers give a page the location, the camera
  and the keys only over HTTPS.

## 2. Start it with Docker

`compose.yaml` runs the server behind Caddy, which gets the certificate by itself. Ports 80 and 443
have to be open.

```sh
QG_DOMAIN=queryguard.example.org docker compose up -d --build
```

The first start makes this server's circuit keys and takes a few minutes. `docker compose logs -f`
shows how far it is. Then get the code that makes your browser the admin, and type it in at
`/admin`:

```sh
docker compose exec queryguard npm run admin -- setup
```

What has to last is in two volumes: `data` (the database, with backups in `/data/backups`) and
`keys` (what answers are checked with). `docker compose down` keeps them. **`down -v` deletes both.**

These container files were written on a computer without Docker. What the image holds was tried by
hand, on Windows; the image itself is built and started for the first time by the check on GitHub.

## 3. Start it without Docker

You need Node.js 24 or newer.

```sh
npm ci
npm run build
npm run build:web
NODE_ENV=production QG_BACKUPS=/var/backups/queryguard npm run api
```

Let something start it again when it ends: a systemd service, or Windows' Task Scheduler. It stops
on `SIGTERM`, and gives requests under way ten seconds.

Put a web server with HTTPS in front that passes everything on to port 3000, and tell QueryGuard its
address with `QG_TRUST_PROXY`. Otherwise all visitors look like one, and share one request limit.

## 4. Settings

They are environment variables, checked at the start: a wrong or misspelt one stops the server and
says what is wrong.

| Setting | If not set | Meaning |
|---|---|---|
| `NODE_ENV` | | `production`: the admin always needs a code, and the log is one JSON object a line |
| `HOST`, `PORT` | `127.0.0.1`, `3000` | Where it listens. `0.0.0.0` lets other computers in |
| `QG_DB` | `data/queryguard.db` | The database file |
| `QG_TRUST_PROXY` | | Addresses of the web servers in front, such as `10.0.0.5`, `loopback` or `uniquelocal` |
| `QG_LIMITS` | `on` | `off` removes the [request limits](#request-limits) |
| `QG_LOG` | `info` in production | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent` |
| `QG_METRICS_TOKEN` | | Opens [`/api/metrics`](#7-watch-it). 24 characters or more |
| `QG_BACKUPS` | | A folder. The server then [backs itself up](#5-backups) |
| `QG_BACKUP_HOURS`, `QG_BACKUPS_KEPT` | `24`, `14` | How often, and how many stay |
| `QG_TILES`, `QG_TILES_CREDIT` | OpenStreetMap | Where map pictures come from: an https address with `{z}`, `{x}` and `{y}`, and whose maps they are. `none` for no maps |
| `QG_HOOK_HOSTS` | | Computers on your own network that webhooks may go to, such as `hr.internal`. Without this, only public addresses |
| `DOOR_HOST`, `DOOR_PORT` | `0.0.0.0`, `3443` | Where **Let phones in** listens. Not used in production |

OpenStreetMap's own servers are meant for light use. With many people looking at maps, name another
source in `QG_TILES`.

### Request limits

Whoever sends too much gets status 429 and how long to wait. The pages and the client file wait and
try again.

| Who | In a minute |
|---|---|
| One address, everything together | 20,000 |
| One phone, from one address | 120 |
| One verifier's account | 1,200 |
| One address trying setup codes | 10 |

## 5. Backups

With `QG_BACKUPS` set, the server copies its database while it works, checks the copy, and deletes
the oldest ones. Beside the copies it keeps the circuit keys, once for as long as they stay the
same.

| Command | |
|---|---|
| `npm run backup` | Make one now |
| `npm run backup -- list` | Which there are |
| `npm run backup -- check <copy>` | Is it whole, and does its log add up |
| `npm run restore -- <copy>` | Put one back. **Stop the server first** |

With Docker, a restore is:

```sh
docker compose stop queryguard
docker compose run --rm queryguard npm run backup -- list
docker compose run --rm queryguard npm run restore -- /data/backups/<copy>
docker compose start queryguard
```

- **Copy the backup folder to another computer**, regularly. A copy on the same disk is lost with it.
- **A backup holds personal data**: which phone answered what, and when. It also holds the key that
  signs the log, and the secrets of webhooks. Guard it like the database.
- A restore keeps the database that was there under another name, and says which.
- After a restore, phones and dashboards that had seen a later state of the log report that entries
  are missing. That is what the signed log is for. Tell people why.
- What was erased since the copy was made is back after a restore. Erase it again.

**To move to another computer**, copy the backup folder there, set QueryGuard up, and restore the
newest copy before the first start.

## 6. The keys that must not get lost

| Key | Where it is | If it is lost |
|---|---|---|
| **The admin's** | In the admin's browser | Nobody can publish rules. Make a **recovery file** on the admin's Overview and keep it off that computer, with its passphrase elsewhere. Without one: `npm run admin -- setup`, and then every phone's owner has to accept the new admin |
| **A verifier's** | In its browser, or its program | Make a new one and have the admin approve it. Names and planned visits are in that browser too: **Account**, **Save a copy** |
| **The circuits'** | `circuits/build` | Old answers and receipts can't be checked any more. They are in the backups |
| **The log's** | In the database | It is in the backups |

`npm run build` keeps the circuits' keys that are there. `npm run build -- --again` makes new ones,
and puts the old ones among the backups.

## 7. Watch it

- **`/api/health`** answers if the server runs. **`/api/ready`** answers 200 only if it can use its
  database.
- **`/api/metrics`** has figures for Prometheus or another monitor, with the header
  `Authorization: Bearer <QG_METRICS_TOKEN>`. All names begin with `queryguard_`.

| Figure | Look into it when |
|---|---|
| `backup_age_seconds` | It is over 1.5 times your interval, or missing |
| `event_loop_delay_seconds` | It stays over 0.1: the server is overloaded |
| `requests_total{status="500"}` | It grows. The log has the reason, with the same request id the answer had |
| `requests_total{status="429"}` | It grows: somebody sends too much, or `QG_TRUST_PROXY` is missing |
| `webhooks_waiting` | It grows: a receiver is down |
| `database_bytes` | The disk is filling up |
| `answers_total`, `questions_waiting`, `phones` | To see what is normal for you |

The log names requests by route and never holds tokens, positions or which phone it was about.

## 8. How much it can carry

`npm run load -- 500 2000 4000` starts a server on an empty database and lets that many phones do
what they do all day: ask every four seconds, and send a seal every minute. On a laptop
(Intel i3-1315U, Windows, both ends on it):

| Phones | Requests a second | 95% answered within | 99% | Failed |
|---|---|---|---|---|
| 500 | 133 | 6 ms | 8 ms | 0 |
| 2,000 | 533 | 6 ms | 8 ms | 0 |
| 4,000 | 1,066 | 7 ms | 10 ms | 0 |

Each run took ten seconds, so it says nothing about months of data. Checking a proof takes the
server about 7 ms more. Run it on your own server before you promise anything.

All phones of a site often share one internet address. The request limit for one address allows
about 1,200 phones there.

## 9. Updates

```sh
npm run backup                 # or: docker compose exec queryguard npm run backup
git pull
docker compose up -d --build   # without Docker: npm ci, npm run build, npm run build:web, start again
```

The database is brought up to date at the start, and an older version can't open it afterwards: to
go back, restore the backup. If a circuit has changed, `npm run build` makes new keys and saves the
old ones among the backups.

## 10. Before real people use it

**What the software can't settle for you:**

- [ ] **Nobody independent has checked its security.** Have it done before anything important rests
      on it.
- [ ] **The circuit keys come from one computer.** Whoever kept its random numbers could make false
      proofs. Where that matters, make them in a ceremony with several people.
- [ ] **The law where you are.** Tracking staff or customers has rules in most places: what for, how
      long, who has to agree. QueryGuard shows people a notice and lets them say no, which doesn't
      make it lawful by itself.
- [ ] **Another way for people without a working phone.** "No proof" is not evidence of absence.
- [ ] **Patient fakes pass.** See [attack-lab.md](attack-lab.md). Where people gain by cheating, put
      up site screens.
- [ ] **A phone records only while its page is open.** Try it on your people's own phones first.

**What to set up:**

- [ ] HTTPS, `NODE_ENV=production`, `QG_TRUST_PROXY`
- [ ] `QG_BACKUPS`, copied to another computer, and one restore tried
- [ ] The admin's recovery file, stored safely
- [ ] A monitor on `/api/ready` and `backup_age_seconds`
- [ ] Under **Limits**: who runs this, how to reach them, and how long answers are kept
