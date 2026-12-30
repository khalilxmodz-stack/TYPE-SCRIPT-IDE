# TS Studio

**A free, open-source TypeScript IDE for Android. No ads.**

TS Studio is a lightweight Android code editor focused on TypeScript development. The application UI and all in-app messages are English.

## Project status

This repository contains the first development milestone:

- [x] Android application foundation (Kotlin)
- [x] Bundled, offline CodeMirror 6 editor
- [x] TypeScript-aware syntax highlighting
- [x] Basic editor autocompletion
- [x] File explorer backed by app-private storage
- [x] Multiple editor tabs
- [x] Create, open, edit, and save files
- [x] GitHub Actions debug APK build
- [x] ARM 32-bit (`armeabi-v7a`) and ARM 64-bit (`arm64-v8a`) APK outputs
- [ ] TypeScript diagnostics and project-aware language services
- [ ] JavaScript/TypeScript execution runtime
- [ ] Integrated interactive terminal
- [ ] npm package and project configuration support

Code execution is not available yet. The runtime will be designed and tested in a later milestone.

## Tech stack

- **Android host:** Kotlin
- **Editor:** CodeMirror 6
- **Editor build:** Vite
- **Android build:** Gradle + Android Gradle Plugin
- **CI:** GitHub Actions

The editor assets are bundled into the APK. The application does not need a network connection to load the editor and does not include advertising or analytics SDKs.

## Build locally

Requirements:

- JDK 17
- Android SDK Platform 35 and Android Build Tools 35
- Gradle 8.9
- Node.js 20 or newer

Build the editor assets first:

```bash
cd editor
npm install
npm run build
cd ..
```

Then build the Android application from the repository root:

```bash
gradle assembleDebug
```

APK files are generated in:

```text
app/build/outputs/apk/debug/
```

The ABI split outputs include `armeabi-v7a` for 32-bit ARM devices and `arm64-v8a` for 64-bit ARM devices. A universal APK is also generated.

## GitHub Actions

The **Android APK** workflow runs on pushes to `main`, pull requests, and manual dispatches. It builds the web editor, assembles the Android APKs, and uploads them as a workflow artifact.

Open the repository's **Actions** tab, select **Android APK**, and download the artifact from a successful run.

## Workspace and privacy

Project files are currently stored in the application's private workspace. They are not uploaded to a server. A future milestone will add a user-selected shared-folder workflow.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE).
