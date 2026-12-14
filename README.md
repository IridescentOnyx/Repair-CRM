# Repair CRM

A repair-tracking system for a retro game console repair shop (Game Boy, SNES, N64, Genesis, PS1…).
Technicians log incoming devices, track status, notes, diagnoses, parts and photos. Each customer
gets a private link to follow their repair's progress.

Started as a CSC 380 group project.

## How it works

| Part | Location | Served at |
|------|----------|-----------|
| API server (Node + Express) | `backend/` | `http://localhost:4380` |
| Technician app | `frontend/index.html` | `/` (sign-in required) |
| Customer tracking page | `frontend/track.html` | `/track/<token>` |
| Policies, Terms, References | `frontend/pages/` | `/pages/*.html` |
| MySQL database | `backend/database/setup.sql` | n/a |

The backend serves the front end too, so there's only one thing to run.

The front end is plain HTML, CSS and JavaScript modules, with no build step or framework:
- `frontend/css/styles.css` is the single stylesheet (colors, spacing and components).
- `frontend/js/` holds one small module per feature: `board.js`, `panel.js`, `new-repair.js`, `track.js`, plus shared `api.js` and `ui.js`.
- The Terms of Service text lives in `frontend/pages/terms.txt`. Edit that file, not the HTML.

`javascript/` contains early class prototypes (`R_order.js`, `Customer.js`, …). The app doesn't use them.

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

### 3. Configure the server

```sh
cp .env.example .env
```

Edit `.env` and set `DB_PASSWORD` to the password from step 2. Every setting is explained in
[`backend/.env.example`](backend/.env.example).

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

## Customer tracking links

Creating a repair (`POST /repairs`) returns a `link` like
`http://localhost:4380/track/<64-character token>`. The link also appears in the repair's Overview tab, with a
copy button. Send it to the customer. The page shows a progress tracker, notes marked "Visible to customer",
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
| GET | `/track/:token`, `/track/:token/data` | Customer tracking page and its data |

Repair statuses: Received → Under Review → Waiting for Parts → In Progress → Done → Shipped.

## Troubleshooting

- **`Can't connect to local MySQL server through socket`**: MySQL isn't running.
  Run `brew services restart mysql`. If it still won't start, check whether macOS is blocking it
  under System Settings → General → Login Items.
- **Login says the password hasn't been configured**: run `npm run set-password`, then restart the server.
