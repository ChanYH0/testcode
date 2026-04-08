# COMP3334 Secure IM — Run Guide

This document explains how to install and run the Secure IM project on **Windows 10 or 11**. The stack is a **Node.js HTTPS + Socket.IO server** and a **Vite + React client**. The database is **embedded SQLite** (`sql.js`); you do not install a separate database server.

---

## 1. Prerequisites

- **Node.js** (LTS recommended), including **npm**  
  Install from https://nodejs.org — 64-bit Windows is fine. In PowerShell, `node -v` and `npm -v` should print versions.
- **A modern browser** (Chrome, Edge, or Firefox).  
  You will need to accept a **self-signed certificate** for `https://localhost:<server-port>` the first time the page talks to the API (usually port **8443**).

---

## 2. Project layout

```
code/                      ← open this folder in your editor / terminal
  package.json             ← scripts: install:all, dev, dev:server, dev:client
  RUN_GUIDE.md
  server/
    .env.example
    src/
    db/schema.sql          ← schema reference / submission import
    package.json
  client/
    .env.example
    src/
    package.json
```

Replace `code` with your actual path (for example `G:\sem2\3334\GP\TeamID\code`).

---

## 3. Environment files — must you copy `.env.example`?

**Short answer: no — copying is not required for a normal first run.** Both parts have safe defaults in code when `.env` files are absent.

| File | Required before run? | What happens if it is missing |
|------|---------------------|--------------------------------|
| **`server/.env`** | **No** | The server loads settings from `server/src/config.js` defaults (same idea as `.env.example`: port **8443**, local HTTPS URL, allowed dev origins). Use a real `SERVER_SECRET` in production. |
| **`client/.env`** | **No** | The client uses **`https://localhost:8443`** as the API/WebSocket base URL (see `client/src/util/api.js`). |

**When you should copy them anyway**

- **`server/.env`**: Copy `server/.env.example` to `server/.env` when you want to **change the port**, **tighten `SERVER_SECRET`**, or **edit `ALLOWED_ORIGINS`** without editing source. Command (PowerShell, from the `server` folder):

  ```powershell
  copy .env.example .env
  ```

- **`client/.env`**: Copy `client/.env.example` to `client/.env` when the **server is not on 8443**. Set `VITE_API_BASE_URL` to the exact URL printed in the terminal (for example `https://localhost:8444`). Restart the client after changing this file.

  ```powershell
  cd ..\client
  copy .env.example .env
  ```

The server uses `dotenv` and reads `server/.env` **if that file exists**; if it does not exist, defaults in code still apply.

---

## 4. Install dependencies (one-time)

**`server`** and **`client`** each have their own **`node_modules`** (full dependency trees). The **`code`** root only needs **`concurrently`** to run **`npm run dev`**.

From the **`code`** folder:

```powershell
cd path\to\code
npm run install:all
```

That command installs **server** packages, then **client** packages, then **root** (for `concurrently`).  

If installs are **corrupted** (errors like **cannot find** `socket.io\index.js` or `vite\index.js`, or Vite **UNRESOLVED_IMPORT** for `vite`), do a full reset from **`code`**:

```powershell
npm run reinstall
```

That runs **`npm run clean`** (deletes **`node_modules`** in **`code`**, **`server`**, and **`client`**) then **`npm run install:all`**.

---

## 5. Run the app

### Recommended: one terminal (server + client)

From the **`code`** folder:

```powershell
cd path\to\code
npm run dev
```

This starts the **server** and **Vite dev client** together (using **`concurrently`** from the root `devDependencies`). In the output:

1. Wait for a line like: `Secure IM server listening on https://localhost:8443` (or another port if 8443 is busy).
2. Note the **Local** URL for the client (often **http://localhost:5173**; if 5173 is taken, Vite uses **5174** or similar).
3. Open that **http** URL in your browser — **not** the server’s **https** URL for normal UI use.

### Optional: two terminals

From **`code`**:

```powershell
npm run dev:server
```

```powershell
npm run dev:client
```

### Direct server command (advanced)

```powershell
cd server
npm run dev
```

Equivalent to `node src/index.js` with `dotenv` loading `server/.env` if present.

---

## 6. First run: certificates and database

The first time the server starts successfully it will:

- Create **TLS files** under `server/tls/` (for example `localhost.key.pem`, `localhost.cert.pem`).
- Create **`server/data/db.sqlite`** and the application tables.

---

## 7. Browser console (F12) and certificates

**Development (`npm run dev`):** the Vite dev server **proxies** `/api` and `/socket.io` to the HTTPS backend. The page talks to **http://localhost:5173** only, so you usually **do not** get browser TLS errors for the API in the console.

**If the server is not on 8443:** set **`VITE_DEV_PROXY_TARGET`** in **`client/.env`** to the same URL the server printed (for example `https://localhost:8444`), then restart **`npm run dev`**.

**Production build / direct API:** if you open the built UI against **`https://localhost:…`** directly, accept the **self-signed certificate** for that host once, or set **`VITE_DEV_NO_PROXY=true`** in dev only if you intentionally bypass the proxy (the browser will then validate the API’s HTTPS certificate).

---

## 8. Port 8443 already in use

If another program (including an old server) uses **8443**, this project **tries the next ports** (8444, 8445, …) automatically.

- If the terminal says it is listening on **https://localhost:8444** (for example), set **`VITE_DEV_PROXY_TARGET=https://localhost:8444`** in **`client/.env`** and restart the client — **or** stop the other process so the server can use 8443 again.

---

## 9. Using the application

- **Register**: Choose register, enter **username** (rules shown in the UI) and **password** (at least 10 characters). Save the **OTP secret** once; add it to an authenticator app (for example Google Authenticator).
- **Login**: Username, password, and the current **6-digit OTP**.
- **Friends**: After login, use **+ Add**, enter another user’s username. The other user must **Accept** under **Pending friend requests**.
- **Chat**: Select a contact, send messages. Optional **time-to-live** for self-destruct messages. **Sent** / **Delivered** indicates progress.
- **Identity fingerprint**: Compare with your contact through a separate channel if you need stronger assurance.

---

## 10. Database file for submission

For coursework that asks for a schema/import file, use:

**`server/db/schema.sql`**

The live server creates the same structure inside **`server/data/db.sqlite`** on first run.

---

## 11. Troubleshooting

| Symptom | What to try |
|--------|-------------|
| Missing npm packages (`cors`, `socket.io`, etc.) | Run `npm install` in `server` and `client`, or `npm run install:all` from `code`. |
| Client shows server health error | Confirm the server terminal is running; match **`VITE_API_BASE_URL`** to the printed **https://localhost:…** URL; accept the TLS warning for that host. |
| OTP always invalid | Use the **current** 6-digit code; re-check the secret you enrolled at registration. |
| `EADDRINUSE` on 8443 in older setups | Current server code falls forward to the next free port; update **`client/.env`** or free port 8443. |

---

## 12. Other useful commands

| Command | Purpose |
|---------|---------|
| `npm run build` (from `code`) | Production build of the client into `client/dist`. |
| `npm run start` (from `code`) | Start the server via `server`’s `start` script (production-style). |

---

End of run guide.
