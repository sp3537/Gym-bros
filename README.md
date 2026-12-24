# Gym Duo

A mobile-friendly group gym log with a weekly leaderboard, dated check-ins, arrival times, streaks, and optional proof videos. Members can view the dashboard after signing in. Attendance is recorded through a one-way phone Shortcut check-in.

## Start on your computer

1. Install Node.js 24 or later.
2. Open a terminal in this folder and run `npm start`. There are no packages to install.
3. Open [localhost:3000](http://localhost:3000).
4. Try `shlok` / `shlok-local-demo`, `ansh` / `ansh-local-demo`, or `vansh` / `vansh-local-demo`. Use a private browser window to try another account at the same time.
5. The dashboard shows each member's attendance and arrival time. No one can manually mark a visit skipped or pending.

If you see a blank white page or only the Gym Duo logo, check the address bar. Start the project with `npm start` and use the address printed in Terminal. Opening `public/index.html` directly or with VS Code Live Server cannot run login or the dashboard.

The local version includes sign-ins, attendance history, one-way check-in codes, proof uploads and playback, weekly progress, streaks, and automatic cleanup. Attendance is in `data/gym.sqlite`. Local videos are in `data/videos/`. Stop the server with Ctrl+C. Restarting the server signs everyone out but keeps their records.

## Defaults

- The week runs Monday through Sunday in America/New_York, with a goal of three visits per friend. Change `TIME_ZONE` or `WEEKLY_GOAL` in `.env` if needed.
- A date with no arrival is shown as No check-in. Browse older dates with the date picker or week controls.
- A streak counts consecutive calendar days with a check-in. A day without a check-in ends it. The best streak uses the full history.
- Each friend can upload one video per elapsed date in the current week after marking Went. Signed-in friends can play it. Use **Remove video** on your own check-in to delete an upload and make room for a replacement. Your attendance stays saved. The site hides expired proof as soon as the new week starts. The server checks for deletion on startup and once a minute. It catches up after downtime and retries failed deletions.
- Local cleanup deletes the video file and its proof record. OneDrive cleanup moves it to the drive's recycle bin. Attendance is retained in both modes.

## Connect OneDrive

The app uses application credentials for **Microsoft 365 work or school OneDrive**. A personal Microsoft account such as an Outlook.com OneDrive needs a different sign-in flow. Local mode needs no Microsoft account.

1. Copy `.env.example` to `.env`. Set a password in each of `FRIEND_1_PASSWORD`, `FRIEND_2_PASSWORD`, and `FRIEND_3_PASSWORD`. Optionally set the usernames and display names.
2. In Microsoft Entra, register a single-tenant application. Create a client secret and save its **value**. Set `MS_TENANT_ID`, `MS_CLIENT_ID`, and `MS_CLIENT_SECRET` from the registration.
3. Under API permissions, add Microsoft Graph **application** permission `Files.ReadWrite.All` and have a tenant admin grant consent. This is tenant-wide file access. Use a tenant where the admin has approved that access.
4. Create a dedicated folder in the work or school OneDrive. Get the drive ID and folder item ID from Graph. For example, under an account with access, look up `GET /me/drive` and `GET /me/drive/root:/GymDuo` with the appropriate delegated permission in Graph Explorer. Store the two response IDs in `MS_DRIVE_ID` and `MS_FOLDER_ID`. Keep the target folder and drive settings stable while proofs are active.
5. Set `STORAGE=onedrive` and restart. Mark Went on a date in the current week, upload a short video, confirm it appears in the folder, and try playback signed in as the other friend.

Credentials stay on the server and `.env` is ignored by Git. New uploads use the current storage setting. Existing uploads keep their original storage backend through expiry. Keep working Microsoft credentials configured until any existing OneDrive proofs have been cleaned up.

Microsoft references: [client credentials](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow), [upload](https://learn.microsoft.com/en-us/graph/api/driveitem-put-content), [playback and downloads](https://learn.microsoft.com/en-us/graph/api/driveitem-get-content), [deletion and the recycle bin](https://learn.microsoft.com/en-us/graph/api/driveitem-delete).

## Deploy for your friend

### Render

The included `render.yaml` sets up a paid Starter web service with a 5 GB persistent disk. Render hosts the app, and the disk stores the attendance database and video proofs. The weekly cleanup runs on Render while your computer is off. [Render persistent disk documentation](https://render.com/docs/disks)

1. Put the project files in a private GitHub repository with `render.yaml` at the top level. Copy only package.json, render.yaml, server.mjs, storage.mjs, public/ and .gitignore into a fresh private repository. The public source already tracks SQLite files under data/. Ignore rules cannot protect tracked files or undo previous disclosure. Keep all databases and .env files out of uploads and commits. The hosted site starts with a fresh attendance history.
2. In the [Render Dashboard](https://dashboard.render.com/), choose **New → Blueprint** and connect that repository. Enter a password for each of the three accounts when Render prompts. Passwords must be nonempty. Review the cost before creating the service.
3. When the service is live, open the HTTPS address shown in Render. The usernames default to `shlok`, `ansh`, and `vansh`. To override usernames or display names, set `FRIEND_1_USER` or `FRIEND_1_NAME` in **Environment**, using the matching account number (1, 2, or 3).
4. For each extra friend, add `FRIEND_4_USER`, `FRIEND_4_PASSWORD`, and optionally `FRIEND_4_NAME` in **Environment**. Use 5 for the next friend, and so on. Save and deploy, then share the site link and send each person their own credentials privately. Keep an existing friend on the same account number so their attendance stays associated with them. [Render environment settings](https://render.com/docs/configure-environment-variables)

The Blueprint uses the hosted disk by default. To switch to OneDrive, add the Microsoft settings above and change `STORAGE` to `onedrive` in `render.yaml`.

### Other Node.js hosts

Use an always-on Node.js 24+ host with HTTPS and a persistent disk. The app needs to run as one process. Static file hosting cannot run its server or cleanup timer.

1. Upload this project to your host and set its start command to `npm start`.
2. In the host's private environment settings, set `NODE_ENV=production`, `HOST=0.0.0.0`, and `APP_ORIGIN=https://your-real-domain.example` (no trailing slash). Use the port assigned by the host or set `PORT=3000` if it asks for one.
3. Set `DATA_DIR` to the persistent disk's mounted directory and give the app permission to write there. Use one running instance so sessions and cleanup stay coordinated. Configure the host or reverse proxy to accept 25 MB uploads and allow time for upload processing.
4. Set unique usernames and strong, different passwords. Set `STORAGE=local` to keep videos on that disk, or configure the Microsoft settings above to send them to OneDrive.
5. Launch the service and open the HTTPS site. Check both logins and test upload and playback. Share each person's credentials privately.

Back up the SQLite database consistently using a SQLite backup tool or with the app stopped. On a school or work tenant, OneDrive recycle-bin retention follows that tenant's policy.

## Project files

- `public/` contains the page, styles, and browser interactions.
- `server.mjs` handles login, attendance, the dashboard and cleanup.
- `storage.mjs` handles proof files and the Microsoft Graph connection.

## iPhone arrival setup

Each member uses one simple check-in code in their own arrival automation. The current defaults are `shlok1`, `ansh1`, and `vansh1`. These codes are intentionally easy to use and can be guessed, so anyone who learns a code can check in as that member. Do not treat them as private account passwords.

In Shortcuts → Automation → the existing **Arrive at Crunch Fitness** automation, add **Get Contents of URL** with the website's `/api/check-in` URL. Choose **POST**. Set Request Body to **JSON** and add a text field named `code`, using the member's code as its value. Select **Run Immediately**. The request records the first check-in time for that member on the current New Jersey date. It sends no location coordinates. Repeated requests that day keep the original time.

The dashboard remains sign-in protected, but members cannot edit attendance or mark a day skipped or pending. To configure other codes, set `FRIEND_1_CHECKIN_CODE`, `FRIEND_2_CHECKIN_CODE`, and so on in the host environment. Codes must be unique.

Run `node --test shortcut.test.mjs` for an isolated local HTTP test with a temporary database. See [Apple's Shortcuts API guide](https://support.apple.com/guide/shortcuts/apd58d46713f/ios).
