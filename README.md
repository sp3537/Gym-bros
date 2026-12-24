# Gym Duo

A public, mobile-friendly group gym leaderboard. Anyone with the site link can view attendance, visit times, streaks, and weekly progress. The only way to record a visit is a member's one-way iPhone Shortcut check-in. The site has no sign-in or attendance editing controls.

## Run locally

1. Install Node.js 24 or later.
2. Run `npm start` in this folder.
3. Open the address printed in Terminal, usually [localhost:3000](http://localhost:3000).

## Check-in codes

The default codes are `shlok1`, `ansh1`, and `vansh1`. They are intentionally simple and visible in this public repository. Anyone who knows a code can submit a check-in as that member. Names and codes can be changed with `FRIEND_1_NAME` and `FRIEND_1_CHECKIN_CODE`, and corresponding variables for other member numbers. Codes must be unique.

## iPhone Shortcut

In Shortcuts → Automation → the member's arrival automation, add **Get Contents of URL**. Set the URL to `https://your-site.example/api/check-in`, choose **POST**, and choose **JSON** for Request Body. Add one text field named `code` and set its value to that member's code. Set the automation to **Run Immediately**.

The first request records the arrival time for that member on the current `America/New_York` date. Repeat requests on the same date keep the first time. The Shortcut sends no location coordinates.

## Render

The included `render.yaml` defines the Node web service and persistent disk. The site is public and has no member sign-in. Review the host and plan before deploying. Keep `DATA_DIR` on the persistent disk so attendance history survives restarts.

Run `node --test shortcut.test.mjs` for the local check-in integration test.
