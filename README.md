# CADbook

CAD, drawings and simulation that run **on each visitor's own device**. The Render server only hosts the web app and checks logins, so the free tier is enough: no CAD or solver ever runs there.

```
browser (desktop, laptop, Android, iPhone)            Render free web service
  React + three.js viewer                              static files (Brotli) + login API
  Web Worker: OpenCASCADE (WebAssembly)   <-- app --   no solvers, no model data
  Web Worker: solvers (JavaScript)
  IndexedDB: projects, revisions, downloads
```

- The visitor must **allow** running on their device the first time (a dialog lists their memory and the limits). One heavy job runs at a time, with a time limit, a memory limit and a Cancel button. Cancelling kills the worker, which frees the memory.
- Projects, revisions and exported files live in the visitor's browser. "Save as file" writes a `.cadbook` file to back up or move a project.
- Logos and theme: `public/logo.svg`, black and white.

## Run it

```bash
npm install          # also builds the web app
AUTH_SECRET=change-me npm start     # http://127.0.0.1:3000
npm test
```

Development with hot reload: `npm run dev` (web app only; use `npm start` for login).

One container for self-hosting: `docker build -t cadbook . && docker run -p 127.0.0.1:10000:10000 -e AUTH_SECRET=change-me cadbook`.

## Settings (environment variables)

| Variable | Meaning |
| --- | --- |
| `AUTH_SECRET` | Signs login sessions. **Set it on Render**, otherwise everyone is signed out whenever the server restarts. |
| `ACCESS_CODE` | Optional. Lets people sign in with a name and this shared code, with no account. Works on Render free because nothing is stored. |
| `REGISTRATION` | `closed` turns off account creation. |
| `MAX_USERS` | Account limit (default 500). |
| `DATA_DIR` | Where `users.json` is kept. |

**Free-tier caveat:** Render free web services have no persistent disk and sleep after idle time, so email/password accounts are lost when the service restarts. Access-code sign-in is unaffected, and nobody loses projects, because those are in their own browser.

## Browser support

Chrome, Edge, Firefox, Safari and Android Chrome (WebAssembly, Web Workers and WebGL are required). Phones get smaller limits than computers.

See `REGISTER.md` for what exists, how it is tested and what is not done yet.
