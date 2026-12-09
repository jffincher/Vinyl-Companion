# VinylLens — Google Play Store Upload Guide

Everything required to package **VinylLens** (`com.vinyllens.app`) and submit it to Google Play Console is now configured in this repository.

---

## 1. Files Ready for Google Play Store

- **Android App Bundle & Signing Setup**:
  - `capacitor.config.ts` & `cap-www/index.html` — Points the Android shell to your live HTTPS Next.js backend (keeping `/api/discogs`, `/api/gemini/*`, and `/api/image-proxy` working) with an offline retry screen.
  - `android/app/build.gradle` & `android/app/proguard-rules.pro` — Configured with `applicationId "com.vinyllens.app"`, `targetSdkVersion 36`, R8 minification/resource shrinking, App Bundle splits, and release signing via `android/keystore.properties` or environment variables.
  - `.github/workflows/build-play-release.yml` — GitHub Actions workflow that builds a signed **Android App Bundle (`.aab`)** artifact (`VinylLens-play-store-aab`) ready for Play Console upload.
- **Play Store Store Listing Graphics (`play-store-assets/`)**:
  - `play-store-assets/app-icon-512x512.png` — 512×512 PNG App Icon.
  - `play-store-assets/feature-graphic-1024x500.png` — 1024×500 PNG Feature Graphic.
  - Updated Android `mipmap-*` launcher icons and `drawable*/splash.png` splash screens.
- **PWA / TWA & Play Policy Compliance**:
  - `app/manifest.ts`, `public/pwa-192x192.png`, `public/pwa-512x512.png`, `public/pwa-maskable-512x512.png`, `public/apple-touch-icon.png`, `public/icon.svg`
  - `app/privacy/page.tsx` — Live Privacy Policy page at `/privacy` (required by Play Console).
  - `public/.well-known/assetlinks.json` & `twa-manifest.json` — Included if you also choose to package via Bubblewrap/PWABuilder TWA.

---

## 2. Generate Your Upload Keystore (One-Time Setup)

Run this locally with Java (`keytool`, included with Android Studio / JDK):

```bash
keytool -genkeypair -v \
  -keystore android/app/upload-keystore.jks \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -alias vinyllens
```

Keep `upload-keystore.jks` and its passwords backed up safely (**never commit it to git**).

---

## 3. Build the Signed `.aab` for Google Play Console

### Option A: GitHub Actions (No Android Studio Needed)
1. Encode your keystore as base64:
   - macOS/Linux: `base64 -i android/app/upload-keystore.jks | tr -d '\n'`
   - Windows PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("android\app\upload-keystore.jks"))`
2. In your GitHub repo **Settings → Secrets and variables → Actions**, add secrets:
   - `ANDROID_KEYSTORE_BASE64`
   - `ANDROID_KEYSTORE_PASSWORD`
   - `ANDROID_KEY_ALIAS` (`vinyllens`)
   - `ANDROID_KEY_PASSWORD`
   *(Optional Repository Variable: `CAPACITOR_SERVER_URL` if you deploy to a custom production domain.)*
3. Go to **Actions → Build Google Play Store Release (.aab) → Run workflow** and download **`VinylLens-play-store-aab`** (`app-release.aab`).

### Option B: Android Studio (Local)
1. Copy `android/keystore.properties.example` to `android/keystore.properties` and fill in your keystore path and passwords.
2. Run `npm run mobile:bundle` (or open `android/` in Android Studio and select **Build → Generate Signed Bundle / APK → Android App Bundle**).
3. Upload `android/app/build/outputs/bundle/release/app-release.aab` in Play Console.

---

## 4. Google Play Console Submission Details

- **Package Name**: `com.vinyllens.app`
- **App Name**: `VinylLens`
- **Privacy Policy URL**: `https://<your-deployed-domain>/privacy`
- **App Access**: All core features can be tested immediately using **"Explore Sample Library"** (no login required) or any public Discogs username.
- **Data Safety**:
  - No third-party ads or analytics SDKs.
  - Discogs username/optional token & collection cache are stored locally on-device (`localStorage`) and transmitted only over HTTPS to fetch Discogs metadata or Gemini liner notes/playlists.
- **Store Graphics**: Upload `play-store-assets/app-icon-512x512.png`, `play-store-assets/feature-graphic-1024x500.png`, and at least 2 phone screenshots of the app.
