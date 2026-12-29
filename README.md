# Bright Steward Timer

The version of the church timing app that is for sale. It is a separate copy: it has its own
website and its own database, and does not touch the original app on the `main` branch.
**Do not merge this branch into `main`.**

## How it works

- Each organization signs up with an email and password and gets a 30-day free trial.
- The operator screen sets up and runs the program. The monitor screen is for the TV. It has no
  login and is connected with a 6-character code.
- After the trial, a license key keeps the organization going. A key works for one organization.
- When a trial or license ends the timer locks, but nothing is deleted.
- The owner page lists organizations and makes, renews and turns off license keys.
- `firestore.rules` enforces all of this in the database, not just on the screen.

## Connect it to its own Firebase project

1. Create a new Firebase project. Do not reuse the original app's project.
2. Turn on Email/Password under Authentication, and create a Firestore database in production mode.
3. Add a web app and copy its settings into `firebase-config.json`. These settings are not secret.
4. Publish `firestore.rules` under Firestore > Rules.
5. Sign up in the app with the owner's email, then in Firestore add an empty document to
   `platform_admins` whose ID is that person's User UID (Authentication > Users). Do not put the
   owner's login in a normal organization.

## Work on it

- `npm install`, then `npm run lint` and `npm run build` (output in `dist/`).
- Database rule tests: `npx firebase-tools emulators:exec --only firestore --project demo-rules "npm run test:rules"`
- Practice database: run `npx firebase-tools emulators:start --project demo-service-timer`, then
  `VITE_USE_EMULATORS=true npm run dev`.
