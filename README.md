# ClinicHop Server

The server is a Node.js and Express REST API. Phase 01 exposes `GET /api/health` as a process health check.

With Node.js 22.9.0 or later and npm, run these commands from this directory.

```bash
npm ci
npm start
```

Visit [localhost:5000/api/health](http://localhost:5000/api/health) for `{"status":"ok"}`. Use `npm run dev` to restart on source changes. `PORT` defaults to `5000` and can be supplied by the environment or an optional `.env` file based on `.env.example`.

See [PROJECT_ARCHITECTURE.md](../PROJECT_ARCHITECTURE.md) from the full ClinicHop workspace for the module plan and assignment coverage.

## Reset an existing Admin password locally

From the server directory, confirm that MONGODB_URI and DB_NAME in your environment or local .env target the intended database. A transaction-capable MongoDB deployment is required.

```powershell
npm run reset:admin-password
```

Enter the Admin email, new password and confirmation at the prompts. All three inputs are hidden. Use 16–128 characters with uppercase and lowercase letters. Press Ctrl+C at a prompt to cancel. Never pass passwords as command arguments or pipe input.

The script requires one existing Admin with a password credential. It changes only that credential’s password hash and removes the Admin’s sessions in the same transaction. Sign in again after success. The command does not change provisioning settings, create accounts or start an HTTP server.
