# Tally

A self-hosted personal finance app. Everyone who uses it gets their own account and private data. It pulls transactions from banks through [Plaid](https://plaid.com) or CSV files and answers three questions: where did my money go, am I on budget, and what is due next?

**[Live demo](https://justincordova.github.io/tally/)**: browse the app with made-up data. To edit things too, run it yourself as below.

The backend is Python (FastAPI, SQLAlchemy, Postgres). The frontend is React and TypeScript.

## Try it

You need [Docker](https://docs.docker.com/get-docker/). Demo mode uses generated data, so it needs no bank, keys, or settings.

```sh
docker compose up -d --build --wait
```

Open <http://localhost:8080> and log in:

- Email: `demo@tally.local`
- Password: `tally-demo`

Demo mode treats December 23, 2026 as today, so the numbers are the same on every run. Change anything you like. To start over, run `docker compose down -v` and then the first command again.

Use Chrome, Firefox, or Safari 27 and later. Older Safari versions refuse secure cookies on `http://localhost`, so logging in fails there.

## What it does

- **Overview**: what's left to spend, spending by day, upcoming bills, cash flow, and net worth
- **Spending by month**: every category across up to a year, down to the transactions
- **Review**: an inbox for new transactions that works entirely by keyboard, and spots transfers between your own accounts
- **Activity**: search, filter, split, exclude, add notes, enter cash purchases by hand, and export to CSV
- **Budgets**: monthly amounts, started from what you usually spend, with optional carry-over of leftovers and overspending
- **Recurring**: finds subscriptions and bills, points out price increases, and takes bills you set yourself
- **Rules**: "when the merchant contains X, use category Y", in an order you choose
- **Imports**: daily Plaid syncs, and CSV files with any column layout
- **Ask Tally**: an optional assistant that answers from your own numbers and suggests changes you can apply or undo
- **Accounts for several people**: each with their own private data, which they can delete
- **Backups**: encrypted every day, and restored with one command

## How it works

```mermaid
flowchart LR
    browser([Browser]) -->|localhost or Tailscale| web[web<br>nginx and React]
    web -->|/api| api[api<br>FastAPI and APScheduler]
    api --> db[(Postgres)]
    api -->|daily and on request| plaid[Plaid]
    api -->|only when you ask| ai[AI provider you choose]
    api -->|daily, encrypted| backups[/Backup folder/]
```

Only the web container is reachable, and only from your own computer.

A sync works on one bank at a time:

1. Take a lock in Postgres, so two syncs can't overlap.
2. Fetch every page of changes before saving anything.
3. Save the changes, balances, and new position in one database transaction.

If anything fails, that bank stays exactly as it was and the others still update.

### Decisions worth explaining

| Decision | Reason |
|----------|--------|
| Money is `Decimal`, `NUMERIC`, and strings in JSON | Floats can't store most cents exactly. |
| The bank's data and your edits are separate columns | A sync can't overwrite an edit, because it never writes to those columns. |
| One query decides what counts as spending | Budgets, cash flow, and the overview can't disagree about transfers, refunds, or splits. |
| Rollover is calculated, not stored | Fixing an old transaction fixes every later month. |
| The scheduler checks what's overdue every 15 minutes | A laptop that slept through a sync catches up. No Celery or Redis is needed. |
| The assistant can read but not write | A merchant name could contain instructions for the model. Its suggestions are only saved when you press Apply. |
| Each database session belongs to one user | Every query is limited to that user's rows, so forgetting a filter can't show someone else's data. |
| Endpoints are synchronous | FastAPI runs them in threads, which is plenty for a household and simpler to debug. |
| Tests use a real Postgres and a fake Plaid | Locks, constraints, and SQL are tested for real, without calling a bank. |

[docs/SPEC.md](docs/SPEC.md) has the full rules, including pending transactions, refunds, and loans.

### How recurring charges are found

Detection is a [pure function](api/src/tally/recurring/detect.py): transactions and a date go in, and a list of charges comes out.

1. **Group by merchant.** Names are cleaned up, then names at least 85% similar are joined, so `NETFLIX.COM 0423` and `Netflix` match.
2. **Check the timing.** The days between charges must fit a weekly, monthly, quarterly, half-yearly, or yearly pattern. One missed charge is allowed, and so is one early charge for weekly and monthly patterns.
3. **Check the price.** It must stay within 2% or $0.25, apart from occasional lasting changes. Those become price increases. Bills that vary, such as electricity, need at least five charges and tighter timing.
4. **Predict the next date**, and score how confident the match is.

On 44 labeled examples it scores **93.5% precision and 90.6% recall**: 29 found, 2 false alarms, and 3 missed. The false alarms are the same coffee every Saturday and a yearly birthday dinner. The misses include a subscription with only two charges so far. The examples are made up, so expect real statements to score somewhat lower. To run it yourself:

```sh
cd api && uv run tally evaluate-recurring
```

## Use it with your own data

The steps below set up Plaid's Sandbox, which uses test banks. For CSV files alone, leave the Plaid values empty.

1. If the demo is running, stop it with `docker compose down`, because both use port 8080. Then copy the settings: `cp .env.example .env`
2. Create the encryption keys, and put them in `.env`:

   ```sh
   docker compose build api
   docker compose run --rm --no-deps api tally generate-keys
   ```

   Save copies in a password manager. Without them, neither your backups nor your bank links can be recovered.
3. Set `POSTGRES_PASSWORD` to letters and numbers only, for example from `openssl rand -hex 24`. Postgres keeps the first password it is given, so do this before the first start.
4. Add `PLAID_CLIENT_ID` and your Sandbox `PLAID_SECRET` from the [Plaid dashboard](https://dashboard.plaid.com).
5. On Linux, let the container write backups: `mkdir -p backups && sudo chown 1001 backups`
6. Start Tally, then open <http://localhost:8080> and create your account. Anyone else who can open Tally can create their own, with separate data.

   ```sh
   docker compose up -d --build --wait
   ```

To stop new sign-ups, set `ALLOW_SIGNUPS=false` in `.env` and run that command again.

If you forget your password, set a new one with `docker compose exec api tally create-user you@example.com`. The same command adds an account while sign-ups are off. `tally list-users` shows every account, and `tally delete-user` removes one with all its data.

If port 8080 is still taken, the demo is running. Stop it with `docker compose -p tally-demo down`.

In Plaid's Sandbox, log in to any bank with `user_good` and `pass_good`.

### Ask Tally

The assistant is off until you connect a provider in Settings, under Assistant. It works with your own key for Anthropic, OpenAI, Google Gemini, or OpenRouter. There you also choose the model and whether it can see your transactions, budgets, accounts, and bills. What a question needs is sent to that provider, which bills you for what you use. In demo mode, Tally forgets keys when it restarts.

To keep everything on your computer, use a model server of your own that copies OpenAI's API. For [Ollama](https://ollama.com), set `ASSISTANT_SERVERS=http://host.docker.internal:11434/v1` in `.env` and start Tally again. Then choose "Your own server" in Settings, enter the same address, and pick a model that supports tools. Only addresses in that list work, so nobody with an account can make Tally call other machines on your network.

### Real accounts

Finish the steps above first, and stop Tally with `docker compose down`. Then change these lines in `.env`:

```sh
APP_MODE=production
COMPOSE_FILE=compose.yml:compose.production.yml
```

Use your Production Plaid secret, and create the data volume once. `docker compose down -v` can't delete it.

```sh
docker volume create tally-production-postgres
docker compose up -d --build --wait
```

Then open Tally and create your account. In Production, only the first account can be created on the web. Set `ALLOW_SIGNUPS=true` in `.env` to let others sign up too.

Linking real banks is off until you set `ALLOW_PRODUCTION_LINKING=true`. Plaid's Trial plan allows 10 connections in total for everyone on your Tally, and removing one doesn't free its place.

### Reach it from your phone

Tally only listens on your own computer. With [Tailscale](https://tailscale.com) on both devices, this gives it a private HTTPS address:

```sh
tailscale serve --bg 8080
```

### Backups

Tally saves an encrypted backup every day to `BACKUP_HOST_DIR` and keeps the newest 14. Choose a folder that is also copied off this computer. To save one now:

```sh
docker compose exec api tally backup
```

A backup can only be restored into an empty database of the same mode. Restore **before** starting the app, because the first start fills the database:

```sh
docker compose down
# Sandbox: delete the old data with `docker compose down -v`.
# Production: `docker volume rm tally-production-postgres`, then create it again.
docker compose run --rm api tally restore /backups/<file>
docker compose up -d --wait
```

Check that the backup file is safe before you delete anything. Restoring logs everyone out.

### Updating

Save a backup first, because an update can change the database:

```sh
docker compose exec api tally backup
git pull
docker compose up -d --build --wait
```

### When something goes wrong

An unexpected error shows a reference. Find it in the log to see what happened:

```sh
docker compose logs api | grep <reference>
```

The log never holds amounts, merchants, emails, or keys. For more detail, set `LOG_LEVEL=DEBUG` in `.env` and start Tally again.

## Development

You need Docker, [uv](https://docs.astral.sh/uv/), Node 24, and [pnpm](https://pnpm.io). Run `pnpm install` in the root folder once to turn on the commit checks, and `pnpm install` in `web/`.

```sh
docker compose -f compose.test.yml up -d --wait   # test database
./scripts/check-api.sh                            # format, lint, types, tests, migrations
./scripts/check-web.sh                            # format, lint, types, tests, build
./scripts/generate-api-types.sh                   # after changing the API
./scripts/build-pages.sh                          # the browse-only demo site
```

| Folder | Contents |
|--------|----------|
| `api/src/tally/routes` | HTTP endpoints |
| `api/src/tally/services` | Budgets, reporting, imports, backups, and scheduling |
| `api/src/tally/plaid` | The Plaid client and sync |
| `api/src/tally/assistant` | The assistant's tools and chat loop |
| `api/src/tally/recurring` | Recurring charge detection |
| `web/src/pages` | One file for each page |

GitHub Actions runs the same checks, starts the demo in Docker, and publishes the browse-only demo to GitHub Pages. In the repository settings, set the Pages source to "GitHub Actions" first.
