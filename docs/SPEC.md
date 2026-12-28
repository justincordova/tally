# Tally

> Status: **Approved.**

## Vision

Tally is a self-hosted personal finance app. Several people can use one installation, each with an account and data that nobody else sees. It pulls transactions from banks through Plaid or CSV files and answers three questions: where did my money go, am I on budget, and what is due next?

It is also a portfolio project that demonstrates Python backend work: correct money handling, reliable syncing, sound security, and meaningful tests.

## Goals

- Run demo mode with one Docker Compose command on Intel or ARM. Production needs a one-time volume setup first. The primary host is the developer's Mac.
- Give correct, explainable numbers. Every total can be traced to its transactions.
- Never lose or overwrite a user's edits during a sync.
- Let anyone clone the repo and use demo mode without Plaid keys.
- Offer a browse-only demo on GitHub Pages using generated data.
- Keep the code simple enough for the developer, who is new to Python, to explain in an interview.

### MVP features

1. Accounts with separate data, created and opened on the web
2. Plaid Link, daily sync, and a "Sync now" button
3. CSV import with column mapping, preview, and duplicate detection
4. Transaction list: search, filter, edit category, notes, split, exclude
5. Review inbox for new transactions, with transfers between own accounts matched
6. Categories and rules
7. Monthly budgets with optional rollover per category
8. Recurring charges: upcoming bills and price increases, found by Tally or set by the user
9. Dashboard: spending vs budget, cash flow, net worth, upcoming bills, and spending by month
10. Demo mode with realistic generated data
11. Assistant: answers questions about the user's own numbers and suggests changes to apply

## Non-Goals

- Investments, a mobile app, sharing accounts or budgets between people, savings goals, or moving money
- Currency conversion. Totals are USD only; accounts in other currencies are labeled and left out of totals.
- Plaid webhooks. Tally polls instead.
- Celery, Redis, LangChain, or microservices
- Editing in the GitHub Pages demo

### After the MVP

Do not build these yet, and do not block them:

- A scikit-learn categorizer trained on reviewed transactions, with an LLM fallback when confidence is low
- Evals comparing rules, Plaid, the classifier, and the LLM on accuracy and cost
- Evals for the assistant's answers

## Architecture

```text
Browser ── localhost or Tailscale HTTPS ──> web (nginx: static React app)
                                             │ /api
                                             v
                                            api (FastAPI + APScheduler) ──> Plaid, and an AI provider when asked
                                             │
                                             v
                                            postgres
```

### Key Components

- **web**: React, TypeScript, Vite, TanStack Query, Tailwind, Radix, Recharts, and react-plaid-link. Based on `~/cs/templates/react-starter`, with CI, Docker, and commit hook conventions borrowed from `nextjs-starter`.
- **api**: Python 3.14, FastAPI, Pydantic, SQLAlchemy 2, Alembic, APScheduler 3.x, plaid-python 48 or later (its new SDK), cryptography, the Anthropic and OpenAI SDKs, and uv. It runs as a single process because the scheduler lives inside it.
- **postgres**: the only data store. Its major version is pinned, `api` includes the same major version of `pg_dump`, and the volume uses the path documented for that version.
- **API types**: generated from FastAPI's OpenAPI schema with openapi-typescript. CI fails if they are out of date.

### Repo layout

```text
tally/
├── api/
│   ├── src/tally/
│   │   ├── main.py            # app setup
│   │   ├── config.py          # typed settings from .env
│   │   ├── db.py              # engine and session
│   │   ├── models/            # database tables
│   │   ├── routes/            # HTTP only: validate, call a service, respond
│   │   ├── services/          # business logic
│   │   ├── plaid/             # client wrapper, sign conversion, sync
│   │   ├── assistant/         # Provider clients, read-only tools, and the chat loop
│   │   ├── recurring/         # pure detection logic, no database access
│   │   ├── demo/              # data generator and Pages export
│   │   └── cli.py             # create user, backup, restore, evaluate recurring
│   ├── migrations/
│   └── tests/
├── web/src/                   # pages, components, api, lib
├── scripts/                   # checks, API types, Pages build
├── docs/SPEC.md
├── .github/workflows/         # checks and Pages deploy
├── compose.yml
├── compose.production.yml
├── .env.example
├── AGENTS.md
└── CLAUDE.md                  # points to AGENTS.md
```

### Data Flow

**Plaid sync**

1. Take the user's Postgres advisory lock. If it is already held, report that a sync is running. The lock is transaction-level and lives on its own connection for the whole sync, so it always releases if the sync fails. CSV imports and recurring refreshes use the same lock. Rule edits, deleting a category, removing a bank, and importing or undoing a file wait up to 3 seconds for it first. An edit made during another edit's refresh is picked up as soon as that one ends.
2. For each due Item, fetch every page from `/transactions/sync` before writing anything. On `TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION`, restart from the cursor this update began with.
3. Fetch balances for all accounts from `/accounts/get`. The sync response can leave out accounts with no activity. Accounts the bank no longer shares are closed, and reopen if they come back.
4. In one database transaction per Item, save transaction changes, apply rules, refresh recurring series, and save balances and the new cursor.
5. Record the result in `sync_runs`. One failed Item does not stop the others.

**Scheduling.** At startup and every 15 minutes, Tally checks whether a daily sync or backup is overdue, so a sleeping Mac catches up. Failures wait at least an hour before an automatic retry. A bank that needs a new login is skipped until it is repaired. A newly linked Item stays due at every check until Plaid reports `HISTORICAL_UPDATE_COMPLETE`, because early responses can be empty. At startup, runs left unfinished by a crash are marked as failed.

**Reporting.** One shared query turns each transaction into reporting lines: one line normally, or one per split. It leaves out removed and excluded transactions, hidden accounts, and non-USD accounts. Budgets, cash flow, and the dashboard all use it, so their numbers agree.

### Data model

Every table except `users` has a `user_id`, and names such as categories are unique per user. In `sync_runs` it is empty for backups, which cover everyone. All money columns are `NUMERIC(14, 2)`. Timestamps are stored in UTC.

| Table | Purpose and notable columns |
|-------|-----------------------------|
| `users` | Email, display name, and Argon2 password hash |
| `sessions` | Hashed session token, CSRF token, expiry. Deleting a row logs that session out. |
| `plaid_items` | Encrypted access token, institution, sync cursor, status, `removed_at`. Rows are never deleted. When their user's account is deleted, they are blanked and belong to nobody, because the Plaid plan still counts them. |
| `accounts` | Name, type, currency, current balance. `closed_at`, `hidden`. `plaid_item_id` is empty for CSV accounts, which also store their column mapping. |
| `balance_snapshots` | Unique by account and date. The last balance of the day wins. |
| `transactions` | Original values, user edits, and derived categories in separate columns (see below) |
| `transaction_splits` | Transaction, category, amount, note |
| `categories` | Name, group, kind (`expense`, `income`, `transfer`), `rollover_from` month |
| `plaid_category_map` | Detailed Plaid category to Tally category |
| `category_rules` | Order, match field, match type, value, target category |
| `budgets` | Category, starting month, amount. Unique by category and month. An amount applies until a later row replaces it; an empty amount means the budget stopped. `restores` marks a row that ends a one-month change. |
| `recurring_series` | Normalized merchant and cadence (unique together), expected amount, next date, confidence, previous amount, price change date, detected status, user-dismissed flag, and whether the user set it (`manual`) |
| `assistant_settings` | One row per user: the chosen provider, and which data the assistant may read |
| `assistant_accounts` | One row per user and provider: encrypted API key, model, and the address of a custom server |
| `sync_runs` | Kind (`plaid`, `csv`, `backup`), `plaid_item_id` when relevant, status, timings, counts, sanitized error |

`transactions` columns are grouped by who owns them:

- **Original**, written only by sync or import: provider ID, pending ID, dates, amount, name, merchant, Plaid category, pending flag
- **User**, never written by sync except for the pending and amount-change rules below: category, notes, excluded, reviewed time, the day it counts on (`counted_on`)
- **Derived**, safe to recalculate: Plaid-mapped category, rule category, recurring series, effective date
- **Lifecycle**: source, CSV fingerprint, `import_run_id`, `removed_at`, `auto_reviewed`, `moved_balance`

The displayed category is the first one present: user, rule, Plaid, then uncategorized. The exception is loan accounts, where the category is always Transfer and transactions cannot be recategorized or split.

## Assistant

"Ask Tally" is a chat panel on every page. It runs on the user's own account with Anthropic, OpenAI, Google Gemini, or OpenRouter, or on their own server.

- **Off until set up.** Settings, Assistant holds the provider, its key and model, and one switch each for transactions, budgets, accounts, and bills. Tools for a switched-off area are never offered to the model.
- **Providers.** Each keeps its own key and model, so switching back needs no new key. Claude offers Haiku, Sonnet, and Opus, and starts on Sonnet. The others list the models the key can use, and any other name can be typed. No model is picked for the user, because prices differ, unless there is only one.
- **Your own server** is any address that speaks OpenAI's Chat Completions API, such as Ollama. It has to be listed in `ASSISTANT_SERVERS`, so no account can make Tally call other machines on the network, and redirects are not followed. Its key is optional. A new address clears the saved key and model, so a key is never sent to a server it wasn't meant for.
- **One loop, three clients.** OpenAI uses its Responses API with storing turned off, because its newer models only use tools there. Gemini, OpenRouter, and custom servers use Chat Completions. Anthropic uses its own SDK.
- **SQL and Python do the math.** The model gets every number from read-only tools built on the same services as the pages.
- **It can't change anything.** It can suggest a budget, a category, or a rule. A suggestion becomes a card, and only the user's Apply button saves it, through the same endpoints as the rest of the app. Every applied card can be undone.
- **Bank text is untrusted.** Merchant names and descriptions could contain instructions. That can at worst produce a bad suggestion, because no tool writes. Replies are shown as plain text, bold, and lists, never as links, images, or HTML.
- **Keys** are checked with their provider, encrypted with `TOKEN_ENCRYPTION_KEY`, and never sent back to the browser. Without that setting, as in demo mode, they are forgotten when the api restarts.
- **Privacy.** The data a question needs is sent to the chosen provider. The settings page names it. Chats are not saved in Tally, and a reload clears them.
- The GitHub Pages demo leaves it out.

## Rules

### Money

- Use `Decimal` in Python, `NUMERIC` in Postgres, and strings in JSON. Never use floats.
- Internally, **negative means money out and positive means money in**. Plaid uses the opposite. One function in `plaid/` converts it.
- Plaid's client may deliver amounts as floats. They become `Decimal` through their string form at the same boundary.
- The sign rule applies to transactions only. Balances on credit and loan accounts are stored as the amount owed, so positive means debt. All other accounts are assets.
- A category's kind decides which total a transaction affects. In expense categories, money in reduces spending. In income categories, money out reduces income. Uncategorized money out counts as spending, and uncategorized money in counts as income. Uncategorized money into a credit card is treated as a payment, not income.
- Transfers between own accounts and credit card payments use `transfer` categories and never count as spending or income. Mortgage, car, and student loan payments count as spending on the paying account. Transactions on the loan account itself are always treated as transfers, so a payment is counted once.
- Only moves Plaid labels as between accounts, savings, investments, or loans start as Transfer. Cash withdrawals are spending in Cash. Payment apps, wires, and checks stay uncategorized until the user says what they were.
- Equal and opposite amounts in two accounts within three days are suggested as one transfer in Review. Marking them, or saying they aren't one, reviews both halves. Money leaving a credit card is only suggested when a category already says one side is a transfer. Suggested pairs stay out of the review list and out of marking many transactions at once, so they aren't dismissed by accident.
- Refunds are positive amounts in an expense category, so they reduce that category's spending.
- Splits must add up exactly to the original amount. Every split is nonzero and has the same sign as the original.
- Excluded transactions are left out of budgets, cash flow, and recurring detection.
- Pending and unreviewed transactions count toward totals.
- A transaction belongs to the month of its authorized date, or its posted date if there is none, unless the user chose another day for it to count on. Recurring detection keeps using the bank's date. These are plain `DATE` values and are never converted between timezones. The configured timezone only decides today, the current month, and the snapshot day.
- Net worth is assets minus liabilities, using account balances rather than transactions. Each day uses the latest snapshot on or before that day for every non-hidden USD account that was open on that day, so one failed sync does not cause a dip.

### Budgets and rollover

- Only expense categories can have budgets.
- A new amount applies from that month on, or to that month only.
- The usual amount is the average of the last three finished months. A category used in half of them or fewer is averaged over up to twelve, so a yearly trip isn't mistaken for a monthly cost. Average income works the same way.
- When rollover is on, both leftovers and overspending carry forward. With a $400 budget, spending $350 makes next month $450, and spending $450 makes it $350.
- Rollover is calculated from history, not stored. Correcting an old transaction corrects later months.
- Carry starts at $0 in the later of `rollover_from` and the first budgeted month. Months without a budget reset it to $0.
- Turning rollover on sets `rollover_from` to the current month. Turning it off clears it.

### Pending to posted

- When a posted transaction names a `pending_transaction_id`, carry over the category, notes, splits, excluded flag, and reviewed state. Do this once, when the posted row is first inserted, and hide the pending row in the same step. Later updates never repeat it.
- If the amount changed and splits exist, apply the difference to the largest split by absolute value and return the transaction to the review inbox. If that would change the split's sign or make it zero, drop the splits and return it to the inbox. The same applies when a posted amount is modified. Without splits, a change of more than 25% and $5 also returns it to the inbox.
- Removed transactions are hidden, not erased, so their edits can still be carried over if the posted version arrives later.
- Some banks never provide a pending link. Tally does not guess, so those edits stay on the hidden row.

### Starting history and own entries

- Transactions from before the month an account was added arrive already reviewed, so a new account doesn't open with years of work.
- In accounts without a bank connection, the user can add transactions by hand. Each one moves the balance unless that is turned off. Only these can be deleted.
- Activity exports what its filters match as CSV, with one row per split. Text that a spreadsheet would run as a formula is escaped.

### CSV import

- CSV files can only be imported into CSV accounts, so they never overlap with Plaid. The user enters each CSV account's current balance, and every change records a snapshot.
- The user picks an account, maps columns, date format, and sign convention, then previews before saving. Tally remembers the mapping for that account and opens the preview directly next time.
- Re-importing the same file adds nothing. Two genuine identical purchases in one file are both kept. The fingerprint is date, amount, original description, and occurrence number among identical rows in the file, and is unique per account. Exact matches are skipped before the check below.
- Remaining rows with the same amount and account within three days of an existing transaction are flagged as possible duplicates, and the user decides.
- An import saves completely or not at all. Errors name the row and column. Rows that can't be read block the import until you fix the file or choose to leave them out.
- The preview adds up money out and money in, so swapped signs are easy to spot before saving.
- An import can be undone, which erases the transactions it added. Afterward Tally shows how many still need a category and offers to update the account's balance.
- The user can change a CSV account's type and currency, and close it or open it again. Banks set these for their own accounts.

### Plaid

- Use Sandbox for all development and tests. Never call Production or link a real bank unless the developer explicitly asks.
- The Trial plan allows 10 Production Items in total, shared by every account on this Tally. Removing an Item does not free its slot, and duplicates count.
- Creating a Production Item requires an explicit setting, and shows how many Items Tally has recorded. Plaid's dashboard is the authority on the count.
- After Link succeeds and **before exchanging the public token**, compare the institution, account names, and masks with existing accounts. Exchange a likely duplicate only if the user confirms. At some banks, a second Item can break the first.
- Request 730 days of history when first linking a bank. The default is 90, and it cannot be raised after Transactions is initialized for an Item.
- Save the encrypted access token immediately after exchange. Losing it wastes a slot.
- Repair expired logins with Link update mode, never a new link.
- Use the v2 personal finance category taxonomy, the only one available to newly enabled teams.
- Removing a bank closes its accounts, which leave net worth from that day. The user keeps or hides their history. Hiding it prevents double counting if the bank is linked again.
- Do not set a redirect URI for now. Desktop web can use the OAuth pop-up without one.

### Environments

- `APP_MODE` is `demo`, `sandbox`, or `production`. Each has its own database, named `tally_<mode>`, and Tally refuses to start if they do not match. Each also has its own session cookie.
- The production database uses an external Docker volume, so `docker compose down -v` does not delete it. The volume is created once by hand, because Compose does not create external volumes. `compose.production.yml` sets this up, and production refuses to start without it.
- The Plaid environment is derived from `APP_MODE` and cannot be set separately.
- Demo mode never loads the Plaid client. Its data uses a fixed seed and date, and that date is "today" for all financial logic. Session expiry uses the real clock.
- Demo mode needs no `.env`. Startup loads the data and creates a demo user whose login is shown in the README. This happens in demo mode only.

### Security

- Encrypt Plaid access tokens with Fernet. Never log them or send them to the frontend.
- Hash passwords with Argon2 and limit login attempts. Anyone who can reach Tally can create an account, unless `ALLOW_SIGNUPS=false`, which is the default in Production. That setting still lets the very first account be created. `tally create-user` creates an account, or sets a new password for a forgotten one.
- Keep accounts apart in one place. Each database session is tied to one user, and every ORM query it runs is limited to that user's rows. A session tied to nobody gets an error instead of data. Someone else's ID behaves like one that doesn't exist. Tests try every route with another account's IDs.
- The person who runs Tally holds the database and its keys, so accounts are for people who trust them.
- Use HttpOnly, SameSite session cookies and a CSRF token on every request that changes data. Cookies are always marked Secure. On `http://localhost`, Safari needs version 27 or later; Chrome and Firefox also work.
- Bind ports to localhost. Remote access uses `tailscale serve`, which provides HTTPS.
- Commit only `.env.example`. `.gitignore` is the first file added, and `.dockerignore` keeps `.env` and backups out of images.
- Restoring a backup logs everyone out.
- Encrypt nightly `pg_dump` backups with a separate key and document tested restore steps.
- Write backups to a host folder that is also copied off the Mac. Keep copies of both encryption keys in a password manager, never beside the backups. Without the token key, a restored database cannot reach its banks.
- Never use real financial data in tests, fixtures, screenshots, or commits.

### Logging

- Everything goes to the container log with a time, level, module, and request ID. `LOG_LEVEL` sets how much.
- Each request is one line with its method, route template, status, and duration. The ID is returned in `X-Request-ID`, and in the body of an unexpected error.
- Log events and counts, never amounts, merchants, notes, searches, emails, tokens, or keys.

### Recurring detection

- Input is a list of transactions and today's date: visible, non-excluded money out from USD accounts, without transfers. Output is a list of series with merchant, cadence, expected amount, next date, and price changes.
- Approach: normalize the merchant, group with fuzzy matching (Python's built-in `difflib`), check date gaps against weekly, every two weeks, monthly, quarterly, half-yearly, and yearly cadences, then allow an amount tolerance. Merchant and cadence define a series, so a lasting change beyond the tolerance is a price change, not a new series.
- A series ends when its next charge is overdue beyond a grace period, but never before the end of the month it was due. A series Tally no longer finds is deleted. Refreshing updates existing series and keeps the user's dismissals.
- The user can make any charge a bill with its own cadence, amount, and next date up to two years ahead, or correct one Tally found. Later charges update it, and detection never ends or duplicates it. Deleting its latest payment makes it due again. It isn't listed while its account is hidden.
- It is a pure function with no database access. Labeled fixtures and a script report precision and recall.
- The agent implements it and explains it in enough depth for the developer to defend the design.

### GitHub Pages demo

- The same frontend is built with a demo flag that replaces API calls with saved JSON.
- CI exports the JSON from the real FastAPI app running on generated demo data. The frontend reads "today" from the API.
- The export includes all demo transactions and a fixed range of months. Search and filters run in the browser in this build only.
- It is browse-only. Editing controls explain that the full version runs locally.
- It uses the repository base path and hash-based routes, so refreshing an inner page works on GitHub Pages.
- A small label in the navigation says the data is a demo and links to the repo. The build contains no login, Plaid code, or secrets.

### Interface

The look is calm and typographic. The tally mark, four strokes and one that crosses them, is the logo and appears nowhere else. Pages have no boxes, only space and thin lines, and motion is short and smooth. The largest figure on a page answers its main question, and everything around it stays quiet.

**Dashboard, in reading order**

1. **Left to spend** this month: one large figure and a sentence comparing spending to the expected pace, sitting directly on top of the month chart with no box around them. A second sentence says what stays once the bills still due in budgeted categories are paid. A note under the chart says how much was spent outside the budgets. With no budgets set, show spending so far and an invitation to set one.
2. **Month chart**: one line of the running total in budgeted categories, under a line marking the budget limit, so the gap is what's left. It turns red when over budget. A dotted line shows the expected pace for every day: it steps up when bills are paid or due and reaches the budget at month end. With no budgets, the line is all spending. Bills are rings on the baseline on every remaining due date this month, projected from next date and cadence. Overdue bills appear on today. Pointing at a day shows what was spent on it and so far, and selecting it opens its transactions. The days are one Tab stop, and the arrow keys move between them.
3. **What changed**: up to three plain sentences, such as a category ahead of the same days last month (only if that month has transactions), a price increase dated this month, or a new weekly or monthly charge. A charge is new in the month it first formed a pattern, and only if the account's history starts at least 45 days before it.
4. Bills still due with their total, then budgets closest to their limit, which are left out when there are none
5. Cash flow, with the unfinished month dashed and labeled, then net worth. Its chart appears after a week of history, and the caption says how much of a change comes from newly added accounts.

**Dashboard formulas**

These are calculated in Python and cover only categories budgeted this month.

- **Available** = the sum of each category's budget plus carry.
- **Left to spend** = available − net spending. Refunds raise it and overspent categories lower it.
- **Expected pace** = bills already paid this month + max(0, available − bills paid − bills still due this month) × day of the month ÷ days in the month. Today counts as a full day. Bills are active, non-dismissed recurring series.
- **Pace comparison** = expected pace − net spending. Positive means under pace.
- **Close to a limit** means at least 90% of budget plus carry is spent. If budget plus carry is zero or less, any spending is over.

Example: $3,000 is available, $1,450 rent is due on the 28th, and $1,200 is spent by the 23rd of a 31-day month. Expected pace is $1,550 × 23 ÷ 31 = $1,150, so spending is $50 over pace.

```text
┌───────────┬──────────────────────────────┬───────────────┐
│ Tally   ▯ │ $1,284.20 left to spend      │ What changed  │
│ Search ⌘K │ $96 under expected pace      │               │
│ Overview  │ ─ $3,000 budget ──────────── ├───────────────┤
│ Review  4 │           ____/‾‾‾‾●·····    │ Still due     │
│ Activity  │ ___/‾‾‾‾‾‾                   │               │
│ …         ├───────────────┬──────────────┼───────────────┤
│           │ Budgets       │ Cash flow    │ Net worth     │
│ ◉ Account │               │              │               │
└───────────┴───────────────┴──────────────┴───────────────┘
```

**Navigation.** The sidebar folds to icons with a button or `[`, and the browser remembers it. The account button at its foot opens a menu with settings, theme, and logging out, which is the only way to them apart from Cmd+K. Phones get a top bar and bottom tabs. Cmd+K on a Mac, or Ctrl+K elsewhere, opens a menu that jumps to a page, a category, or an account, or searches transactions. The month, filters, and open transaction live in the URL, so Back closes a transaction. A bad value in a link is ignored. A bank or backup problem is a plain line at the top of every page.

**Logging in.** The login page and the page for creating an account link to each other. A Tally without any accounts opens on the second one. A new account opens on Accounts, where its first bank or CSV account is added. When somebody else logs in, everything loaded for the last person is dropped, in every open tab.

**Other pages.** Each one answers a question people open it for:

- **Spending by month** shows every category across 6 months, 12 months, this year, or last year. Each amount opens its transactions. It opens from Cash flow, so it needs no place in the menu.
- **Activity** shows the active filters in one line, with the controls folded away, and adds up what they match, such as what one store has cost this year. Transfers and excluded transactions are listed but add nothing, and a split adds only its matching part. Searching for a number also finds that amount, in or out.
- **Review** offers to always use a category for a merchant right after one is changed, by button or with `A`. Without a merchant name, it starts a rule from the steady part of the bank description. When many are waiting, everything before this month can be marked reviewed at once.
- **Recurring** opens with what active charges cost in a typical month. Weekly charges count 52 ÷ 12 times and yearly ones 1 ÷ 12. The list follows the month: still due, paid, then later. Newly recognized charges say New for 30 days.
- **Budgets** shows the usual spending while setting an amount, and the first visit can turn all of them into budgets at once. Categories with spending come first and the rest are folded away. A row opens its transactions, and Edit changes its amount. A line compares all budgets with the average income of the same months. Next month can be opened to plan ahead, and shows the bills it already holds. A change can apply to one month only.

**Undo.** Actions that are easy to reverse happen at once and offer Undo, such as reviewing, removing a split, stopping a budget, or saving a rule, which also says how many past transactions changed. Cmd+Z or Ctrl+Z does the same while the offer is on screen. Actions that lose something ask first, in the same place.

**Settings.** Four sections: profile (name, email, password, other devices, deleting the account), assistant (provider, API key, model, what it can see), backups (when the last one was saved), and shortcuts. Changing the email or password needs the current password. Changing the password logs out every other device. Deleting an account needs the password, disconnects its banks, and erases its data. Older backups keep that data until they are replaced. The theme is in the account menu. It follows the device unless the user picks one, and it applies before the first paint.

**Color.** Measured contrast is at least 4.5:1 for all text colors and 3:1 for form field outlines, on both canvas and surface.

| Token | Light | Dark | Use |
|-------|-------|------|-----|
| Canvas | `#FAFBFA` | `#0D110F` | Page background |
| Surface | `#FFFFFF` | `#151917` | Fields, dialogs, popovers |
| Raised | `#EDF0ED` | `#212623` | Hover, tracks, small labels |
| Ink | `#171A18` | `#EFF3F0` | Main text and amounts |
| Muted | `#59615C` | `#A0AAA4` | Secondary text |
| Line | `#E3E7E4` | `#252B28` | Dividers |
| Control | `#C9D0CB` | `#3B443F` | Button and popover edges |
| Field | `#87918B` | `#66716B` | Form field outlines and switches |
| Accent | `#0F6B4F` | `#5CC79A` | Main action, selection, charts |
| Positive | `#0F7350` | `#6FD3A8` | Money in |
| Warning | `#8A5700` | `#EFBD68` | Close to a limit |
| Over | `#B8323F` | `#FF939A` | Over budget or failed |

- Ordinary spending uses ink, not red. Red means something needs attention.
- Category icons have two layers in one of seven soft tones. The tone helps scanning and never carries meaning, because the name is always there.
- Meaning is never shown by color alone. Money in has a plus sign, and budgets say "$42 left" or "$18 over".

**Type.** Besley, a slab face with the feel of banknote numerals, for page titles and large amounts. Onest for everything else. Both are self-hosted with system fallbacks. Amounts use tabular figures, body text does not, and amount columns are right-aligned. Sentence case throughout.

**Budget bars.** Plain bars filled to the share that's used, green, amber close to the limit, and red when over. The amounts beside them say the same thing in words.

**Layout.** Headings, space, and thin lines group things instead of boxes. The transaction list is denser than the dashboard. On phones the dashboard becomes one column in the same order, and dialogs become sheets that can be dragged away. On larger screens, transaction details open in a side panel, so the list stays in place.

**Dates.** Activity filters by ready-made ranges or by two days picked on a calendar, which also works by keyboard. Months are picked from a grid of twelve.

**Charts.** Each chart answers one question, uses direct labels where possible, and has a text or table equivalent. No pie or donut charts.

**Motion.** Every movement shows where something came from or that an action worked: pages rise in, bars fill from the left, popovers grow from their button, amounts roll when they change, and rows slide up when one is reviewed. Menus and page changes stay under 300 ms, while sheets, bars, and rolling amounts take up to 600 ms. It all uses CSS and browser features. Nothing opened by a keyboard shortcut animates, and neither does the command menu. Reduced-motion settings turn movement off.

**Behavior**

- The review inbox works entirely by keyboard.
- With accounts but no transactions yet, the Overview links to Accounts instead of showing zeros.
- Every page has loading, empty, error, and out-of-date states. A failed sync shows when data was last updated and how to fix it. Changing the month or a filter keeps the old numbers, dimmed, until the new ones arrive.
- If one page crashes, the menu keeps working and the page offers a reload.
- An unexpected server error shows a reference that matches a line in the server's log.
- Touch targets are at least 44 px on touch screens.
- Long merchant names, large balances, and zero transactions must not break the layout.

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Frontend base | `react-starter` | FastAPI is the backend, so Next.js would add an unneeded second server |
| Python style | Plain `def` endpoints with sync SQLAlchemy | FastAPI runs these in a thread pool; easier to learn and debug, and ample for a household |
| Edits and originals | Separate columns in one table | A sync cannot overwrite edits, and category priority stays a simple lookup |
| Background jobs | APScheduler with overdue checks | Handles a sleeping Mac without Celery or Redis |
| Sync lock | One Postgres advisory lock per user | Protects shared data such as recurring series, needs no extra service, and releases if the process dies |
| Rollover | Calculated, not stored | Old corrections flow through automatically |
| Public demo | Static snapshot | Free hosting and real backend numbers, without rewriting budget logic in TypeScript |
| Tests | Real Postgres and a fake Plaid client | Exercises real SQL and constraints without calling Plaid |

### Dependencies beyond the handover

The developer left these to the agent. Anything not listed here or in the handover needs approval first.

| Package | Why |
|---------|-----|
| `psycopg` | Postgres driver for SQLAlchemy |
| `argon2-cffi` | Password hashing |
| `pydantic-settings` | Typed settings from `.env` |
| `uvicorn` | Runs FastAPI |
| `python-multipart` | File uploads for CSV import |
| `httpx2` | FastAPI's test client |
| `@tanstack/react-router` | Routing, with typed filters in the URL. Recommended by the starter. |
| `clsx`, `tailwind-merge`, `class-variance-authority`, Radix packages | Used by the interface components |
| `@phosphor-icons/react`, `@fontsource-variable/besley`, `@fontsource-variable/onest` | Icons and typefaces |
| `anthropic` | Claude, for the assistant |
| `openai` | OpenAI, Gemini, OpenRouter, and custom servers, for the assistant |
| `husky`, `lint-staged`, `commitlint` | Commit checks, as in `nextjs-starter` |

## Milestones

Built in one continuous run in this order of dependency, then reviewed and handed over in demo mode for testing.

1. Repo, Docker Compose, CI, health check, login
2. Schema, migrations, demo data generator
3. Plaid Sandbox link and sync
4. Transactions, categories, rules, review inbox
5. Budgets and rollover
6. Recurring detection
7. Dashboard
8. CSV import, backups, GitHub Pages demo, README with architecture diagram and decisions

Before every commit, Ruff, mypy, pytest, the frontend lint and typecheck, frontend tests, and the build must pass. Test priorities are transfers, refunds, splits, rollover, sync, and pending-to-posted.

## Edge Cases & Constraints

- A sync interrupted at any point leaves each Item either fully updated or unchanged.
- Plaid's first history load can take a while, so the interface shows that history is still arriving.
- Yearly charges need at least two occurrences, so they may not be detected with less than about 13 months of history.
- Two subscriptions with the same merchant and cadence are not told apart and may be missed.
- Net worth history begins when Tally starts recording balances. It is not reconstructed.
- Changing a rule recalculates rule categories but never changes manual ones.
- Categories in use cannot be deleted without choosing a replacement, which also updates the Plaid map, rules, splits, and transactions. The replacement keeps its own budget.
- When several rules match, the first in order wins.
- A category can be added while choosing one.
- The GitHub repository is public from the start, which GitHub Pages also requires on the free plan. Secrets and real data must never enter its history.

## Open Questions

- Linking and syncing work with Plaid's Sandbox. No real bank has been linked yet.
- A Production Trial plan is a separate, later decision.

## References

- [Plaid Transactions API](https://plaid.com/docs/api/products/transactions/)
- [Plaid pending and posted transactions](https://plaid.com/docs/transactions/transactions-data/)
- [Plaid transaction errors](https://plaid.com/docs/errors/transactions/)
- [Plaid duplicate Items](https://plaid.com/docs/link/duplicate-items/)
- [Plaid Trial plans](https://plaid.com/docs/account/billing/)
- [Plaid Link update mode](https://plaid.com/docs/link/update-mode/)
- [Plaid Link OAuth](https://plaid.com/docs/link/oauth/)
- [WCAG non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)
- [FastAPI: concurrency and async](https://fastapi.tiangolo.com/async/)
- [SQLAlchemy ORM: transactions](https://docs.sqlalchemy.org/en/20/orm/session_transaction.html)
