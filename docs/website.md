# The QueryGuard website

What the website is for, what is on every screen, and how to run it or put it on the internet.
For how it all works inside, in easy words, read [technical-guide.md](technical-guide.md). For the exact
rules, read [protocol.md](protocol.md).

1. [What it does](#1-what-it-does)
2. [A first look](#2-a-first-look)
3. [Finding your way](#3-finding-your-way)
4. [Phone](#4-phone)
5. [Verifier](#5-verifier)
6. [Admin](#6-admin)
7. [Site screen](#7-site-screen)
8. [Check a receipt](#8-check-a-receipt)
9. [Attack lab](#9-attack-lab)
10. [Use a real phone](#10-use-a-real-phone)
11. [What the answers mean](#11-what-the-answers-mean)
12. [What is kept, and where](#12-what-is-kept-and-where)
13. [Run it on a computer](#13-run-it-on-a-computer)
14. [Put it on Vercel](#14-put-it-on-vercel)
15. [How it is built](#15-how-it-is-built)
16. [When something doesn't work](#16-when-something-doesnt-work)
17. [Industries](#17-industries)
18. [Developers](#18-developers)

## 1. What it does

Somebody sometimes has to know that a phone was at a place: a college taking attendance, or an
agency whose carers visit homes. Usually the phone then sends its location, and the other side
learns far more than it asked for.

With QueryGuard they ask one question, "were you inside this area, at this time?", and get a
**zero-knowledge proof** or no proof. The position never leaves the phone.

One website holds everybody's part:

| Who | Screen | What they do |
|---|---|---|
| The phone's owner | Phone | Records, decides who may ask, and answers |
| The one who asks, called the verifier | Verifier | Asks, takes attendance, counts heads |
| The one in charge, called the admin | Admin | Publishes the zones, the verifiers and the limits |
| A place | Site screen | Shows a changing code, as evidence of really being there |
| Anybody | Check a receipt | Checks a saved answer |

## 2. A first look

- **The start page** (`/`) explains the idea. Drag the phone around the plan and make a proof: it
  is a real one, made in your browser.
- **Live demo** (`/demo`) runs a college with ten simulated phones. Press **Start the demo**, then:
  - **Ask all 10 phones** takes attendance. Six are present. Three send no proof, and the college
    can't tell who of them was elsewhere and who keeps the place private. One used a fake location
    and is denied.
  - **Count the phones** counts who is in the hall, without names.
  - **Ask about that circle** guesses where one person is. QueryGuard widens the question to the
    whole hall.
  - The end of the page lists every message one phone has sent.
- **The other eleven demos** are in the list on that page, or at `/demo/home-care` and so on: carers,
  a building site, guard rounds, a depot, a festival, a fire drill and more. Each has its own
  people, places and question. See [Industries](#17-industries).

The people are made up. The keys, questions and proofs are real.

## 3. Finding your way

- The bar at the side has every screen. On a small screen it is behind the menu button, and the
  parts of a screen are at the foot.
- **Ctrl+K** (Cmd+K on a Mac) goes to any screen by name.
- The light and dark looks are at the bottom of the side bar.
- The website can be installed as an app, from the browser's menu.
- Pages that were open before also open without a connection. A phone goes on recording, and sends
  its seals when the connection is back.

## 4. Phone

`/phone` turns this browser into a phone that can be asked.

| Part | What's there |
|---|---|
| **Questions** | What was asked and answered, the location, and the latest seal |
| **Privacy** | Who may ask, private places, quiet hours, a pause, and the rules in force |
| **Records** | What left this phone, what the server wrote down about it, a speed test, and your data |

**Location.** The phone plays a simulated one to begin with: click the map to move it. It can use
the device's own GPS instead. Then it shows no map, because loading one would tell the map's server
where you are. The page records only while it is open on the screen.

**Sealing.** Every minute the new readings are sealed into a batch. Only the seal and the counts
from the integrity checks are sent. **Seal now** doesn't wait for the minute.

**Who may ask.** Nobody, until you switch them on. With **Ask me before answering its questions**
the phone waits for you each time.

**What you keep to yourself.**

- **Private places**: go there and press **Keep where I am now private**.
- **Quiet hours**: a time of day that the phone never answers about, such as after work.
- **Pause**: record nothing at all. The server can see that no batches come in.

A verifier can't tell the first two from "wasn't there".

**Try to fool the checks** makes the simulated phone jump, or claim fixes that are too good, to show
what the integrity checks notice.

**Your data.** **Save it all** downloads what the phone and the server have about you. **Forget this
phone** deletes it from both. Answers already given stay with those who asked, for as long as the
admin has set, which is a year to begin with.

**Without a connection** the phone keeps recording and sealing. Whether what arrives late still counts
is the admin's choice under **Limits**. If it does, the answer says that it came late, and needs a
fresh fix as well.

**The notice.** Before anything is recorded, the phone shows who runs this, how to reach them, what is
recorded and how long it is kept, in English, Hindi and Marathi. It can be read again under **Privacy**.

## 5. Verifier

`/verifier` opens with a token from the admin. The browser makes a signing key, and the admin has to
approve that key before it can ask.

| Part | What's there |
|---|---|
| **Ask a phone** | One question to one phone: a zone or a circle of your own, inside or outside, a time, and what it's for |
| **Attendance** | The same question to many phones, as a sheet. People can be marked by hand as well, with a reason, and the sheet can be printed or saved as a spreadsheet |
| **Schedule** | Plan who should be where and when, once or every week. The phones are asked when the time is over |
| **People** | Names, numbers and groups, and whose phone is whose. Lists can be imported and exported |
| **Reports** | How often each person was there in a week, a month or your own dates, and what that rests on |
| **Headcount** | How many phones were in a zone, without learning which. A very small number shows only as too few to say |
| **History** | What the server's log says about this verifier |
| **Connect** | Have another system told when an answer is in, or ask from a program |

Open an answer to see its evidence, and what this browser checked by itself: the proof, the
signatures, and that the readings were sealed before the question. **Save a receipt** keeps the
answer as a file that anybody can check.

**Invite people.** Under **People**, add somebody or import a list (CSV), then press **Invite**. The
link or code is for that one person: opened on their phone, it asks them whether you may ask, and the
phone then stands beside their name. **Invitations for all** prints a slip for each, or saves the
links as a spreadsheet.

**Planned rounds are asked while the dashboard is open** in some tab. Rounds whose time has passed are
asked the next time it opens, as long as the phones still remember. To have them asked without it, use
a [scheduled task](#18-developers).

**Names, plans and marks never reach the server.** They are in this browser only. To go on in another
one, press your account's name at the top, then **Save a copy**. The file is locked with a passphrase
that nobody can recover. Your key isn't in it: the other browser makes its own, for the admin to
approve.

**Whoever wasn't proved isn't absent.** The sheets and reports keep apart what a phone proved, what
you marked by hand, and what is simply not known.

## 6. Admin

`/admin` belongs to one browser: it holds the key that signs the rules. The first browser to open
it on the server's computer gets it. On the public website, whoever signs in as an admin has it, on any
computer ([below](#with-and-without-an-account)).

| Part | What it does |
|---|---|
| **Overview** | What is in force, what is left to do, and the recovery file |
| **Zones** | Draw the areas that may be asked about, as circles or as shapes with corners. The map warns when two cross. **Import** takes GeoJSON or a spreadsheet, **Export** makes one |
| **Verifiers** | Add one, hand over its token, approve its key, and say what it may ask for and until when |
| **Limits** | How much organisations can learn. See the table |
| **Users** | On the public website: who can sign in, new passwords, and removing people |
| **Audit log** | Everything that happened, each entry sealed with the hash of the one before. It can be searched, checked and saved |

Nothing counts until you press **Review and publish**. Every publication is a numbered, signed
**edition**, and the phones check the signature.

| Limit | To begin with | Meaning |
|---|---|---|
| Questions | 10 | For each organisation and phone, in 24 hours |
| Smallest zone | 100 m radius | Smaller areas can't be published. The largest circle is 50 km in radius, the largest shape 1,000 km across |
| What one organisation can learn | 100 m radius | The phone refuses if its answers together would place it more closely |
| What several can learn if they share | 50 m radius | The same for all organisations together |
| Refusals | Explained | Whether a verifier is told that QueryGuard refused, or just gets no proof |
| How long answers are kept | 365 days | On the server. From 7 days to 10 years |
| How long phones remember | 1 day | How far back can be asked. Up to 7 days |
| What arrives late | Refused | Whether records count that a phone could send only later |

**Who runs this** is on the same page: the name, how to reach you, and what the phones' owners should
know. Every phone shows it before it records anything.

**The recovery file.** The admin's key is in one browser. If that is lost, nobody can publish rules any
more. Make the file on **Overview**, choose a passphrase, and keep the two apart. With it, another
browser goes on as the same admin. A key made before this was added can't be copied: the page says so,
and what to do instead.

## 7. Site screen

GPS can be faked. For proof that somebody was really there, open `/site` on a tablet at the place
and give it a name. The admin picks it in that zone under **Zones**, and publishes. It then shows a
code that changes every 30 seconds.

From then on a proof of being inside that zone counts only if the phone scanned the code there, with
its camera or with **Scan a site's code** on the Phone screen.

## 8. Check a receipt

`/check` opens a receipt file and works everything out again: whether the phone proved it, and
whether anything was changed since. The file isn't sent anywhere. `npm run check -- receipt.json`
does the same without this website.

## 9. Attack lab

`/lab` shows how well the limits hold. An attacker asks one clever question after another, and you
can step through an attack on a map. The parts cover finding a phone, what the limits do, whether
honest verifiers still get answers, and which fake locations are caught. The method and all numbers
are in [attack-lab.md](attack-lab.md).

## 10. Use a real phone

Open `/connect` and scan the code with the phone.

- **On the public website** that is all, once you are signed in. Without an account, open the website
  on the phone itself: it then works on its own, in that phone's browser.
- **On your own computer**, press **Let phones in** first. The phone has to be on the same Wi-Fi,
  and warns about the certificate, which the computer made itself. The page says what to tap.

Then choose on the Phone screen that it uses its GPS, and allow it. This hasn't been tried on a real
phone yet.

## 11. What the answers mean

| Answer | Meaning |
|---|---|
| **Proved** | A reading sealed at that time lies in the area, and the readings look sound |
| **No proof** | The phone was elsewhere, or off, or its owner keeps that to themselves. It can't be told which |
| **Denied** | The proof holds, but the readings behind it look wrong |
| **Refused** | QueryGuard, on the phone, held back: too many questions, or the answers would place the phone too closely. It doesn't look at where the phone was |

Every proof comes with a rating. **High** counts. **Medium** needs a good fresh reading first.
**Low** is denied.

A proof is about a phone, not a person, and "no proof" is no evidence of absence.
[What it can't do](../README.md#what-it-cant-do) is the full list.

## 12. What is kept, and where

| Where | What |
|---|---|
| In the phone's browser | Its keys, all its readings, and what each organisation was told |
| In the verifier's browser | Its key, the names, the plans and the marks |
| In the admin's browser | The key that signs the rules, and changes not published yet |
| On the public website's server, with an account | The same as below, and for each user the username, a hash made from the password, and their keys, locked with it |
| On the server | Public keys, seals, integrity counts, questions, answers, permissions, the addresses for webhooks and the log |

Private keys can't be read out of the browser, not even by the website. There are two exceptions: a
new admin's key, until its recovery file is made or turned down, and the keys that go with an account. Clearing the browser's data deletes
them. The pages load nothing from other companies but map pictures, from
OpenStreetMap unless the server names another source.

## 13. Run it on a computer

You need Node.js 24 or newer.

```powershell
npm install
```

```powershell
npm run build
```

```powershell
npm start
```

Then open http://localhost:3000. The second command is needed once and takes a minute or two. The
data is in `data/queryguard.db`. All commands and settings are in the
[README](../README.md#commands-and-settings).

## 14. Put it on Vercel

`vercel.json` tells Vercel everything, so there is nothing to fill in:

1. Push the repository to GitHub.
2. On vercel.com, choose **Add New**, **Project**, and import the repository. If it is there already,
   the push deploys it.
3. Leave the build settings alone. If the repository has this folder inside another one, set **Root
   Directory** to it.

The first build takes a few minutes, because it makes the circuits' keys. Vercel usually keeps them
for the next one. If it doesn't, new keys are made, and receipts from before no longer check out on
the website.

### With and without an account

**Without one,** the website works in your browser alone. The whole QueryGuard server runs inside the
page: the live demo, your own zones, a phone, a verifier. Nothing is sent anywhere, and it is still
there the next time you open the page. But other devices can't see it.

**With one,** you have an organisation on the server, and it is the same on every computer and phone:

1. Open **Sign in**, **New account**. Name the organisation, and choose a username and a password of
   10 characters or more. You are its admin. Zones and limits you had already set up in the browser
   come along, not published yet.
2. Under **Admin**, **Users**, add a username for everybody who needs one. An **admin** decides on
   zones, limits and users. A **verifier** asks phones and reads the answers.
3. Publish the rules. A new verifier can ask from then on.
4. People with a phone need no account. Under **Use a real phone** is the link, or the code to scan,
   that puts a phone into your organisation. Whoever has the link can add a phone, but can't change
   anything.

Up to 100 people can have a username in one organisation. You stay signed in for 30 days. After ten
wrong passwords an account is shut for 15 minutes.

**A forgotten password can't be sent by email,** because the website asks for none. Another admin can
give you a new one under **Users**. So add a second admin at the start. If the only admin forgets the
password, nobody can change that organisation's rules any more.

**Your keys travel locked.** They are encrypted in your browser with your password before the server
keeps them. The server gets neither the password nor the keys. Somebody who stole the database could
still try to guess a weak password, so choose a long one.

### Connect the database

Accounts need storage, because Vercel's servers have no lasting disk. Until it is connected, the
website says that accounts aren't open yet, and everything else works in the browser.

With **Supabase**, which has a free plan:

1. On supabase.com, make a new project. Choose the region **South Asia (Mumbai)**: the website's
   server runs there too.
2. Open **SQL Editor**, paste all of [supabase.sql](supabase.sql), and press **Run**. That makes the
   one table the website needs, closed to everybody but its server.
3. In the project on Vercel, open **Settings**, **Environment Variables**, and add two:
   - `SUPABASE_URL`, the project's address, such as `https://abcdefgh.supabase.co`
   - `SUPABASE_SECRET_KEY`, the **secret key** from Supabase's **Settings**, **API Keys**. The older
     `service_role` key works too, as `SUPABASE_SERVICE_ROLE_KEY`. Mark it as sensitive.
4. Deploy again. **Sign in** then offers new accounts.

**Keep the secret key secret.** Whoever has it can read and delete everything in the database. It
belongs in Vercel's settings and nowhere else: not in the code, not in a chat.

A free Supabase project is paused after a week in which nobody used it. Open it on supabase.com and
press **Restore**. The data is still there.

**Upstash for Redis** works as well: add it under **Storage** in the project on Vercel, which sets
`KV_REST_API_URL` and `KV_REST_API_TOKEN`. Its free plan counts every request, and an open phone asks
about every 12 seconds. If both are connected, the website uses Supabase.

An organisation is stored after every change, and kept until an admin deletes it. Each one is stored
whole, which suits a class or an office rather than thousands of phones.

**For one organisation with lasting data, use a server of its own**: [operations.md](operations.md)
has the steps, with Docker or without. Webhooks need one too, because on Vercel nothing runs between
two visits.

### Try it before you deploy

```powershell
npm run build:vercel
```

```powershell
npm run preview:vercel
```

The first makes what Vercel would, in `.vercel/output`. The second serves it at
http://localhost:3100, by the same rules.

## 15. How it is built

```mermaid
flowchart LR
  subgraph Browser
    P[Phone] --- C[Rules and proofs: packages/core]
    V[Verifier] --- C
    A[Admin] --- C
  end
  C -->|signed messages| S[API: apps/api]
  S --> D[(SQLite)]
  D -.->|on Vercel| R[(Supabase or Redis)]
```

| Part | Made with | Where |
|---|---|---|
| Every screen | React and TypeScript, built with Vite. Maps by Leaflet | `apps/web/src/`, a folder for each screen |
| The shared look | Plain CSS with variables, light and dark | `apps/web/src/shared/`: `base.css`, `ui.css`, `ui.tsx` |
| The frame, menus and Ctrl+K | React | `apps/web/src/shell/` |
| Proofs | Circom circuits, and snarkjs (Groth16) in the browser | `circuits/` |
| The rules | TypeScript, the same in browser and server | `packages/core/` |
| The API | Fastify and Node's SQLite | `apps/api/` |
| The API on Vercel | The same, one database for each organisation | `apps/api/src/`: `vercel.ts`, `spaces.ts`, `keep.ts`, `accounts.ts` |
| The API inside the page | The same rules on a store in memory, for the demo and for use without an account | `apps/web/src/local/` |
| The client for programs | TypeScript, built into one file | `packages/client/` |
| Opening without a connection | A service worker | `apps/web/public/sw.js` |
| What Vercel gets | A folder in its Build Output format | `scripts/vercel.ts` |

**To add a screen**, write a component, and add it to the list in `apps/web/src/shell/screens.ts`.
The menu, the search and the address come from that list. The one HTML file, `apps/web/index.html`,
only starts React.

## 16. When something doesn't work

| What you see | What to do |
|---|---|
| "The QueryGuard server isn't running" | Run `npm start` in this folder. The page carries on by itself |
| "Another browser is the admin", on your computer | Use that browser, or run `npm run admin -- setup` and type the code in |
| "Another browser is the admin", on the public website | You came in by a link for phones. An admin signs in with username and password |
| "Accounts aren't open yet" | [Connect the database](#connect-the-database). The demo works without |
| "Its table isn't there yet" | Run [supabase.sql](supabase.sql) in Supabase's SQL Editor |
| "The database didn't answer" | A free Supabase project is paused after a week without use. Restore it on supabase.com |
| You are signed out by itself | An admin gave you a new password, or 30 days are over |
| A new zone or verifier has no effect | Press **Review and publish** on the Admin screen |
| The verifier can't ask | Its key has to be approved and published, and the phone's owner has to switch it on under **Who may ask** |
| No answer comes | The Phone screen has to be open somewhere. A phone's browser stops when it locks |
| An invitation only works on this computer | Press **Let phones in** on **Use a real phone** first, or put the server on the internet |
| A webhook doesn't arrive | **Connect** shows the last try and what went wrong. An address inside your own network has to be allowed in `QG_HOOK_HOSTS` |
| **Refused** | See **Limits** on the Admin screen: the questions are used up, or two zones cross |
| Everything is gone on the public website | Without an account it is in one browser. Clearing its data deletes it, and private windows forget it |
| It looks wrong on an old phone | It needs Chrome 105, Safari 16 or Firefox 121, or newer. Those are from 2022 and 2023 |
| The first proof takes a while | The browser is loading the circuit, a few megabytes. The next is faster |
| Vercel's build fails | Its last lines say why. `npm run build:vercel` does the same on your computer |

## 17. Industries

`/industries` has a page for each of twelve kinds of use: schools, home care, construction, field
service, security, transport, events, fire drills, public works, farming, insurance, and regional
rules. Each page says

- which questions it answers there, and with which screen,
- which limits suit it, and why they differ from the usual ones,
- **what it can't do**, such as counting hours or replacing a register that the law asks for,
- what the phones' owners read, as a first version to change.

**See it work** opens the demo. **Set this server up** fills in the limits and the notice. It changes
nothing until you publish, and your zones and verifiers stay as they are.

The suggestions come from [reading about each field](research.md#13-twelve-fields-and-what-they-ask-for).
They are a start, not legal advice, and no promise that a rule is met.

## 18. Developers

`/developers` is for asking from your own software.

| Part | What's there |
|---|---|
| **First steps** | An account for the program, one file to download, and a program to begin with |
| **Scheduled tasks** | Commands for Windows' Task Scheduler and for cron |
| **Webhooks** | How a message looks, and how to check who sent it, in JavaScript and Python |
| **API reference** | Every address. `/api/openapi.json` is the same for programs |

`queryguard-client.mjs` needs Node.js 20 or newer and nothing else. It is a library, and a command
too: `node queryguard-client.mjs help`. It checks every proof by itself, so a program needn't take the
server's word. Download it from the server it is for: that server's circuit keys are in the file.
