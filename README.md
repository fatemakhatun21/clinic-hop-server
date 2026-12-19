# ClinicHop Server

The server is a Node.js and Express REST API. Phase 01 exposes `GET /api/health` as a process health check.

With Node.js 22.9.0 or later and npm, run these commands from this directory.

```bash
npm ci
npm start
```

Visit [localhost:5000/api/health](http://localhost:5000/api/health) for `{"status":"ok"}`. Use `npm run dev` to restart on source changes. `PORT` defaults to `5000` and can be supplied by the environment or an optional `.env` file based on `.env.example`.

See [PROJECT_ARCHITECTURE.md](../PROJECT_ARCHITECTURE.md) from the full ClinicHop workspace for the module plan and assignment coverage.
