# Spannr Android app – build, test and publish

The Android app is the same Spannr app you use on the web and on iPhone, packaged as a real app. Everything is already in the project (`android/` folder): the app ID `au.spannr.app`, the icons, the camera, location and NFC permissions, live updates and Tap to Pay. You can build it on **Windows or a Mac**.

There are four parts. Do them in this order:

1. [One-time setup on your computer](#1-one-time-setup-on-your-computer)
2. [Firebase, for push notifications](#2-firebase-for-push-notifications) – **do this before you first run the app.** Without it, the app closes as soon as it asks to send notifications.
3. [Run it on your Android phone](#3-run-it-on-your-android-phone)
4. [Publish on Google Play](#4-publish-on-google-play)

---

## 1. One-time setup on your computer

1. **Install Android Studio** from developer.android.com/studio (free). Open it once and click through the setup wizard with the standard options. It downloads the Android tools, which takes a while.
2. **Install Node.js** from nodejs.org, using the **LTS** button.
3. **Get the project.** The easiest way is **GitHub Desktop** (desktop.github.com):
   sign in → **File → Clone repository** → `EternalReptiles/Mechanic-App` → Clone.
   If you already cloned it for the iPhone app, click **Fetch origin** and then **Pull** to get the latest version instead.

---

## 2. Firebase, for push notifications

Android phones get notifications through Google's **Firebase Cloud Messaging**. It's free. You'll make two things: a file for the app, and a key for Spannr's server.

### a. Create the Firebase project and get the app file

1. Go to **console.firebase.google.com** and sign in with your Google account. A Google account for the business is best.
2. **Create a project** and call it `Spannr`. You can turn Google Analytics **off**, because Spannr doesn't need it.
3. On the project's home page, click the **Android** icon to **add an Android app**:
   - **Android package name:** `au.spannr.app`. This must be exact.
   - **App nickname:** `Spannr`
   - Leave the SHA-1 box empty.
   - Click **Register app**.
4. Click **Download google-services.json**.
5. Put that file in the project's **`android/app/`** folder, next to `build.gradle`. The project is usually at `Documents/GitHub/Mechanic-App`.
6. Click **Next** through the rest of Firebase's steps. Spannr already has the code changes it describes.
7. In **GitHub Desktop**, commit the file with a message like "Firebase file for Android" and click **Push**. That way future builds have it. This file isn't a secret: it only says which Firebase project the app belongs to.

### b. Give Spannr's server permission to send notifications

1. In Firebase, click the **⚙ gear → Project settings → Service accounts** tab.
2. Click **Generate new private key → Generate key**. A `.json` file downloads.
   **This file IS a secret.** Don't email it, don't put it in GitHub, and don't paste it into a chat, including with Claude.
3. Open the file in Notepad or TextEdit, select everything (Ctrl+A or Cmd+A) and copy it.
4. Go to **supabase.com/dashboard** → the **Mechanic App** project → **Edge Functions** → **Secrets** (sometimes under *Manage secrets*).
5. **Add a new secret:**
   - **Name:** `FCM_SERVICE_ACCOUNT`
   - **Value:** paste the whole file contents, from the first `{` to the last `}`.
   - Save.
6. Delete the downloaded key file from your computer. You can always generate a new one in Firebase.

Spannr's server picks it up automatically, with nothing to deploy. iPhone notifications keep working as before.

---

## 3. Run it on your Android phone

### Get the phone ready (once)

1. On the phone, go to **Settings → About phone** and tap **Build number** 7 times. You'll see "You are now a developer".
2. Go to **Settings → System → Developer options** (on Samsung: **Settings → Developer options**) and turn on **USB debugging**.
3. Plug the phone into the computer with a USB cable. On the phone, tap **Allow** when it asks about USB debugging. Tick "Always allow from this computer".

### Build and run

Open **Terminal** (Mac) or **Command Prompt** (Windows) and run these, one line at a time:

```sh
cd Documents/GitHub/Mechanic-App
npm install
npm run build
npx cap sync android
npx cap open android
```

The last line opens the project in Android Studio. The first time, wait until the bar at the bottom finishes **Gradle sync**, which can take a few minutes.

At the top of Android Studio, pick **your phone** from the device list, then press the green **▶ Run** button.

Spannr opens on your phone. Sign in with your normal Spannr login, and your jobs and customers are all there. After about 3 seconds it asks to send notifications: tap **Allow**.

**Test a notification:** text "test" to Spannr's number (0420 166 285) from another phone, or ask a customer to reply to a text. You should get a Spannr notification within a few seconds.

**Next time:** after pulling new code, run `npm run build` and `npx cap sync android`, then press ▶ again. Day-to-day changes don't need this, because the app updates itself from app.spannr.au the same way the iPhone app does. Use **Settings → Check for updates now**.

---

## 4. Publish on Google Play

### a. Developer account (once)

1. Go to **play.google.com/console** and sign up. It costs **US$25 once**, not every year like Apple.
2. Choose the account type:
   - **Organisation:** use this once your company exists. It needs the company's **D-U-N-S number** (the same one Apple uses) and goes straight to the public store.
   - **Personal:** in your own name. Google makes new personal accounts run a **closed test with at least 12 testers for 14 days** before the app can be public.
3. Google checks your ID, which takes a few days.

### b. Make the upload key (once) and build the app bundle

1. In Android Studio: **Build → Generate Signed App Bundle or APK → Android App Bundle → Next**.
2. Under *Key store path*, click **Create new…**:
   - Save it somewhere safe **outside** the project folder, e.g. `Documents/Spannr keys/spannr-upload.jks`.
   - Choose a strong password for the key store and the key. **Alias:** `spannr`.
   - Fill in your name and **Country code** `AU`. The other fields are optional.
   - **Back up this file and its passwords** in a password manager and a second copy, e.g. USB or cloud. You need them for every update. If you lose them, Google can reset the key, but it's slow.
3. Choose **release**, then **Create**. Android Studio makes `android/app/release/app-release.aab`.

### c. Create the app in Play Console

1. **Create app** → name **Spannr**, **App**, **Free**, then tick the declarations.
2. Work through the **Set up your app** checklist:
   - **Privacy policy:** `https://spannr.au/privacy/`
   - **App access:** Spannr needs a login, so give Google a **demo login** to review with. Make a test business with a few sample jobs; never use your real customers.
   - **Ads:** No.
   - **Content rating:** answer the questions (a business app, no user-generated content shown publicly).
   - **Target audience:** 18+.
   - **Data safety:** say what Spannr stores: account details (email, name), customers' names, phones, addresses and vehicle details, photos and videos the mechanic takes, location while on a job, and payment info, which Stripe handles. Data is encrypted in transit, and users can ask for deletion (Settings → Account → Close account).
   - **Financial features:** Spannr takes card payments through Stripe (a payment app/processor).
3. **Store listing:** short description, full description, the icon (512×512) and at least 2 phone screenshots. Spannr's icon is in the `assets/` folder.
4. **Release:**
   - Personal account: **Testing → Closed testing → Create release**, upload the `.aab`, add your 12+ testers' Gmail addresses, and keep it running 14 days. Then apply for production.
   - Organisation account: **Production → Create release** and upload the `.aab`.
5. Send it for review. Google usually takes a few days for a new app.

### Later updates

Live updates cover most changes. You only need a new Play Store upload when the native side changes, for example a new plugin, permission or Android version. When you do:

1. Open `android/app/build.gradle` and add 1 to `versionCode` (e.g. `1` → `2`). Also change `versionName` (e.g. `"1.1"`).
2. `npm run build`, then `npx cap sync android`.
3. **Build → Generate Signed App Bundle** with the same key, upload it, and roll it out.

---

## Tap to Pay on Android

Spannr's Tap to Pay works on Android too, through Stripe. Unlike Apple, Google doesn't need to approve it.

- The phone needs **NFC**, **Android 11 or newer**, a screen lock, and must not be rooted. Most Samsung, Pixel and Oppo phones from the last few years work.
- Turn on **NFC** in the phone's settings.
- Card payments must be set up in **Settings → Card payments**, the same as on iPhone.

## If something goes wrong

| Problem | Fix |
|---|---|
| The app closes straight after opening | `google-services.json` is missing from `android/app/`. Do step 2a, then `npx cap sync android` and ▶ again. |
| No notifications | Check the phone's **Settings → Apps → Spannr → Notifications** is on, and that the `FCM_SERVICE_ACCOUNT` secret is saved in Supabase (step 2b). Open Spannr once after saving it. |
| Phone not in Android Studio's device list | Unplug and replug, tap **Allow** on the phone, and try a different cable (some only charge). |
| "SDK location not found" or Gradle errors | In Android Studio, **File → Sync Project with Gradle Files**. If it asks to install missing parts, click Install. |
| Notification icon shows as a grey square | Cosmetic only. Tell Claude and it will add a proper Android notification icon. |
