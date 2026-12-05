# Doctor Tracker API

The Express API manages doctors, patients, articles, and care records. Better Auth handles passwords, Google sign-in, and sessions; API routes use those sessions for role checks.

## Start the backend

1. Install packages with `npm install`.
2. Copy `.env.example` to `.env`.
3. Set the MongoDB URLs, a 32-character `BETTER_AUTH_SECRET`, and Google OAuth credentials.
4. Start the API with `npm run dev`.

The API listens on `http://localhost:5000`. Better Auth uses `http://localhost:5000/api/auth`; the REST API uses `http://localhost:5000/api/v1`.

## Google OAuth

Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env`. Add this authorized redirect URI in Google Cloud Console:

```text
http://localhost:5000/api/auth/callback/google
```

The frontend origin must also be authorized in Google Cloud Console and configured as `FRONTEND_URL`.

## Useful commands

| Command | Description |
|---|---|
| `npm run dev` | Start the API with automatic restart |
| `npm start` | Start the API once |
| `npm run seed` | Reset application/auth data and create an administrator |
| `npm run smoke` | Run API smoke checks |

`npm run seed` clears existing app data and Better Auth accounts before inserting sample clinic records and the administrator configured by `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`. Run it only when you want to reset the database. Newly created doctor and patient accounts use the password entered by the administrator; public signup lets users choose either role.

## Structure

- `src/auth` — Better Auth setup and request role checks
- `src/config` — environment and MongoDB connections
- `src/models` — MongoDB data models
- `src/modules` — API routes and controllers grouped by feature
- `src/services` — shared application logic
- `src/seeds` — optional database reset and starter records
