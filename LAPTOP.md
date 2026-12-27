# Python solver from the hosted site (Windows laptop)

1. Install Python, Git and CalculiX.
2. `git clone https://github.com/muhammadalmahdi001/Repo2`
3. Run `setup-laptop.bat` once. It asks where `ccx_dynamic.exe` is.

The helper then starts at every sign-in, and `https://cadbook.onrender.com/?laptop=1` shows Solver,
Heat and Design. Use Chrome or Edge and click Allow if asked about local network access.

- The helper listens on `127.0.0.1:8765` and serves only this laptop and the address in
  `CADBOOK_SITE` (default `https://cadbook.onrender.com`).
- At each start it runs `git pull`, so whatever is on `main` runs on the laptop.
- `?laptop=0` turns the helper off in that browser.
- To stop it starting with Windows, delete `cadbook-helper.bat` from the Startup folder
  (Win+R, `shell:startup`).
