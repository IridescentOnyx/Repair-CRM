# Repair CRM

A repair-tracking system for a retro game console repair shop (Game Boy, SNES, N64, Genesis, PS1…).
Technicians log incoming devices, track status, notes, diagnoses, parts and photos. Each customer
gets a private link to follow their repair's progress, and an email at each step.

Started as a CSC 380 group project.

## How it works

| Part | Location | Served at |
|------|----------|-----------|
| API server (Node + Express) | `backend/` | `http://localhost:4380` |
| Technician app | `frontend/index.html` | `/` (sign-in required) |
| Customer tracking page | `frontend/track.html` | `/track/<token>` |
| MySQL database | `backend/database/setup.sql` | n/a |

The backend serves the front end too, so there's only one thing to run.

The front end is plain HTML, CSS and JavaScript modules, with no build step or framework:
- `frontend/css/styles.css` is the single stylesheet (colors, spacing and components).
- `frontend/js/` holds one small module per feature: `board.js`, `panel.js`, `new-repair.js`, `track.js`, plus shared `api.js`, `config.js` and `ui.js`.

The shop's refund, privacy and terms policies aren't copied here. The tracking page links to the
Shopify store's own policy pages (set `SHOP_URL`), so there's only one version to keep up to date.

## Requirements

- [Node.js](https://nodejs.org/) 20.9 or newer
- MySQL 8 or newer

On macOS with Homebrew:

```sh
brew install node mysql
brew services start mysql
```

## Setup

### 1. Install dependencies

```sh
cd backend
npm install
```

### 2. Create the database

Make a database and a user for the app. Pick your own password:

```sh
mysql -u root
```
```sql
CREATE DATABASE repair_crm;
CREATE USER 'repair_crm'@'localhost' IDENTIFIED BY 'your-db-password';
GRANT ALL PRIVILEGES ON repair_crm.* TO 'repair_crm'@'localhost';
```

Load the tables and sample data:

```sh
mysql -u repair_crm -p repair_crm < database/setup.sql
```

> ⚠️ `setup.sql` drops and recreates every table. Running it again **erases all data**.

Then apply the database updates in `database/migrations/`:

```sh
npm run migrate
```

**After every update to this project**, run `npm run migrate` again. It only applies changes that
haven't been applied yet and never deletes data, so it's always safe to run.

### 3. Configure the server

```sh
cp .env.example .env
```

Edit `.env` and set `DB_PASSWORD` to the password from step 2. Every setting is explained in
[`backend/.env.example`](backend/.env.example). Also set `SHOP_URL` (the Shopify store address) and
`SHOP_EMAIL` (where customers can reach the shop).

### 4. Set the technician password

```sh
npm run set-password
```

Run this directly in a terminal. It hides your typing and needs at least 12 characters.
Only a salted hash is saved to `.env`, never the password itself.

### 5. Start it

```sh
npm start
```

Open http://localhost:4380 and sign in with the technician password.

The server prints whether customer emails are on. To turn them on, see **Email setup** below.

## Email setup

Customers get an email when their repair is created (with their tracking link) and each time its
status changes. In the repair's Overview tab you can resend the tracking link or turn status emails
off for that repair. In the Work tab you can email an update note ("Visible to customer" notes only).
Every email sent, or failed, is listed in the repair's History tab.

Emails are sent through any SMTP service. Put the settings in `backend/.env` and restart the server.

**Gmail** (easiest to start; Google limits this to about 500 emails a day):
1. Turn on 2-Step Verification for the Google account.
2. Create an app password at https://myaccount.google.com/apppasswords.
3. Set:
   ```
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_USER=yourshop@gmail.com
   SMTP_PASS=the-16-character-app-password
   MAIL_FROM=Retro Byte Meister <yourshop@gmail.com>
   SHOP_EMAIL=yourshop@gmail.com
   ```

**A transactional email service** (Resend, Postmark, Amazon SES, …) is better once the shop sends
more email or uses its own domain. Each one gives you an SMTP host, user and password to use the same way.

**Testing without sending:** set `MAIL_TRANSPORT=log` and leave `SMTP_HOST` empty. Emails are
printed in the server window instead of being sent.

To change the wording customers receive, edit [`backend/email-templates.js`](backend/email-templates.js).

## Customer tracking links

Creating a repair (`POST /repairs`) returns a `link` like
`http://localhost:4380/track/<64-character token>`. It's emailed to the customer automatically when
email is set up. The link also appears in the repair's Overview tab, with copy and resend buttons. The page shows a progress tracker, notes marked "Visible to customer",
parts and photos. Internal notes, the diagnosis and customer contact details stay hidden.

Set `BASE_URL` in `.env` to the site's public address so the links work outside your machine.

## Tests

```sh
cd backend
npm test
```

Most tests use a fake database and need no setup. Two integration tests run against a real MySQL
database. They're skipped unless you point them at a **separate** test database through these
environment variables:

| Variable | Value |
|----------|-------|
| `MYSQL_TEST_ALLOW_WRITES` | `1` |
| `MYSQL_TEST_DATABASE` | a name matching `repair_crm_*test`, e.g. `repair_crm_test` |
| `MYSQL_TEST_SOCKET` | absolute path to the MySQL socket, e.g. `/tmp/mysql.sock` |
| `MYSQL_TEST_USER` / `MYSQL_TEST_PASSWORD` | a user with access to that database |
| `MYSQL_TEST_ADMIN_PASSWORD` | the MySQL `root` password |

## API overview

Everything except `/auth/*` and `/track/*` requires a technician login.

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/auth/session` | Is the current browser signed in? |
| POST | `/auth/login`, `/auth/logout` | Sign in / out |
| GET, POST | `/repairs` | List repairs / create one (customer + device) |
| GET, PATCH, DELETE | `/repairs/:id` | View, edit or delete a repair |
| PATCH | `/repairs/:id/status` | Move a repair to a new status |
| GET, PATCH | `/repairs/:id/diagnosis` | Read / update the diagnosis |
| GET, POST | `/repairs/:id/notes` | List / add notes (public or technician-only) |
| PATCH | `/notes/:id` | Edit a note |
| GET | `/repairs/:id/history` | Edit history |
| GET, POST | `/repairs/:id/parts` | List / add parts |
| PATCH, DELETE | `/parts/:id` | Update / remove a part |
| GET, POST | `/repairs/:id/photos` | List / upload photos |
| DELETE | `/photos/:id` | Remove a photo |
| GET | `/notifications/status` | Is customer email set up? |
| POST | `/repairs/:id/notify` | Email the tracking link (`{"type":"link"}`) or a public note (`{"type":"note","note_id":1}`) |
| PATCH | `/repairs/:id/notify` | Turn status emails on/off (`{"notify_customer":false}`) |
| GET | `/track/:token`, `/track/:token/data` | Customer tracking page and its data |
| GET | `/site.json` | Shop name, store address and contact email for the tracking page |

Repair statuses: Received → Under Review → Waiting for Parts → In Progress → Done → Shipped.

## Troubleshooting

- **`Can't connect to local MySQL server through socket`**: MySQL isn't running.
  Run `brew services restart mysql`. If it still won't start, check whether macOS is blocking it
  under System Settings → General → Login Items.
- **Login says the password hasn't been configured**: run `npm run set-password`, then restart the server.
- **`Unknown column 'r.notify_customer'`** or similar database errors after an update: run `npm run migrate`.
- **Emails fail to send**: the server window logs the reason. With Gmail, check you used an
  app password (not the normal account password) and that `MAIL_FROM` uses the same address as `SMTP_USER`.
