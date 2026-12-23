# Gym Duo

A mobile-friendly website for a group of friends, with three accounts built into the local demo. Each person can edit their own attendance. Everyone in the group can see the weekly dashboard, current and best streaks, and this week's proof videos.

## Start on your computer

1. Install Node.js 24 or later.
2. Open a terminal in this folder and run `npm start`. There are no packages to install.
3. Open [localhost:3000](http://localhost:3000).
4. Try `shlok` / `shlok-local-demo`, `ansh` / `ansh-local-demo`, or `vansh` / `vansh-local-demo`. Use a private browser window to try another account at the same time.
5. Select a date, mark Went, and upload an MP4, MOV, or WebM of up to 25 MB. MP4 with H.264 is a good choice for playback across devices.

If you see a blank white page or only the Gym Duo logo, check the address bar. Start the project with `npm start` and use the address printed in Terminal. Opening `public/index.html` directly or with VS Code Live Server cannot run login or the dashboard.

The local version includes both logins, attendance history, proof uploads and playback, weekly progress, streaks, and automatic cleanup. Attendance is in `data/gym.sqlite`. Local videos are in `data/videos/`. Stop the server with Ctrl+C. Restarting the server signs both users out but keeps their records.

## Defaults

- The week runs Monday through Sunday in America/New_York, with a goal of three visits per friend. Change `TIME_ZONE` or `WEEKLY_GOAL` in `.env` if needed.
- Each date starts Pending. You can make corrections to past attendance using the date picker or browse older weeks with the week controls.
- A streak counts consecutive calendar days marked Went. Pending today keeps yesterday's streak visible. Skipped today ends it. The best streak uses the full history.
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

Deploy the updated server and public folder together. Keep TIME_ZONE=America/New_York for New Jersey. Back up any existing hosted database before startup. Startup adds a nullable arrival column and a shortcut_keys table. Use the actual HTTPS origin shown by Render. Never use localhost on the phone.

1. Each participating friend signs in on their iPhone, opens **iPhone Shortcuts · Automatic check-in**, and copies the displayed URL.
2. In Shortcuts → Automation → your existing **Arrive at Crunch Fitness** automation, keep **Show Notification** and add **Get Contents of URL**. Replace any previous action output in the URL field with the copied URL. For the first test only, append **/test**.
3. Expand the action. Choose **POST**, leave Request Body at **JSON** with zero fields, and add a Text header named **Authorization**. On the website tap **Create key**, then **Copy value**. Paste it into the header value, including the Bearer prefix and space. Tap **Done** on the site to hide it. Never share this automation, the key or screenshots of the header.
4. Add **Show Result** using Contents of URL and run once. Allow the connection if prompted. Expect “Connected. No check-in saved.” Remove **/test** and **Show Result**, select **Run Immediately** and save. The existing notification confirms the trigger only. Refresh the signed-in dashboard to confirm receipt.
5. On arrival, the server marks Went using the first received request for that Eastern date. An offline or delayed request may miss the arrival or record a later time. Select a date to see everyone's times. A manual Went has no timestamp. Skipped or Pending clears a recorded time and permits a fresh check-in. The phone handles the location trigger. Send no coordinates, address, gym name or account password.
6. To disconnect, tap **Revoke key** and disable the action. Creating another key invalidates the previous one. Signing out leaves the automation active. Anyone with the key can mark that account present until revocation, but cannot read the dashboard with it.

Run `node --test shortcut.test.mjs` for an isolated local HTTP test with a temporary database. See [Apple's Shortcuts API guide](https://support.apple.com/guide/shortcuts/apd58d46713f/ios).
