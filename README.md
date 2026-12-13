# VivaComply Easy Access

VivaComply is a React + Express + Prisma/SQLite workspace prototype for fast animal-facility logging. It includes a PWA shell, browser push notifications, printable room/cage QR labels, a command palette, a touch quick-action bar, verified staff badge/PIN switching, and an animal-care reference checklist.

## Run locally

1. Install Node.js 20 or newer.
2. Copy `.env.example` to `.env` and replace the placeholder `SESSION_SECRET` before using any real records.
3. Install dependencies and initialize the local SQLite database:

   ```sh
   npm install
   npm run db:setup
   ```

4. Start the development app:

   ```sh
   npm run dev
   ```

   Open `http://localhost:5173`.

The local demo seeds four staff badges (Admin, Lab Vet, PI, Technician) with unique, random four-digit PINs and prints those initial PINs to the seed command's terminal. If `DEMO_STAFF_PIN` is explicitly set, it overrides all four PINs for local demo convenience; do not set a shared PIN in a real facility. Staff can update their PIN after switching in.

On Windows PowerShell, use:

```powershell
Copy-Item .env.example .env
# Edit .env and replace SESSION_SECRET before adding real records.
npm.cmd install
npm.cmd run db:setup
npm.cmd run dev
```

## Alerts and push notifications

The API evaluates protocol expiry (<30 days), animal quota (>90%), and room temperature (<20°C or >24°C) and records alerts in SQLite. Protocol and quota checks run at startup and every 15 minutes while the server is running; room excursions create an alert as soon as a room reading is logged. An alert is sent to subscribed devices when first created, with delivery attempts recorded in the notification ledger. Push notifications require a secure context (HTTPS, or localhost), browser permission, and a verified staff session.

For production, configure `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` in the server environment. If neither key is set, a keypair is generated once and saved in the SQLite `AppConfig` table for local demos. Do not mix an environment keypair with an existing keypair unless subscriptions are migrated. Optional SMTP delivery is enabled by setting `SMTP_HOST` and `SMTP_FROM`, with port/TLS/auth settings as needed. Staff email addresses must be replaced with verified facility addresses before enabling mail.

Run `npm run build` to create the production client bundle, then `npm start` to serve the API and bundle from the same origin. Use HTTPS in production; protect the database and set a strong, persistent `SESSION_SECRET`.

## Animal-care guidance

The Care guidelines page summarizes the supplied article's high-level emphasis on CCSEA/IAEC oversight and the 3Rs (Replacement, Reduction, Refinement). It is a prompt for staff, not a complete regulatory checklist or a substitute for current official CCSEA rules, an institution's IAEC-approved protocol, veterinarian direction, or facility SOPs. The institution must verify and maintain its own applicable requirements.

## Operational notes

- Session bearer tokens are held in React memory only; refresh, lock, or switch staff to clear the active session.
- PINs are salted and hashed with Node.js `scrypt`; the server limits repeated badge/PIN attempts.
- Offline mode caches the app shell only. New logs, API data refreshes, and alert delivery require connectivity.
- QR labels deep-link into the Daily Logs page and encode the active origin. Print and test labels on the facility's intended phones/tablets before applying them.
- Example room, cage, protocol, and log records are seeded demo data and must be replaced with the facility's verified register before operational use.
