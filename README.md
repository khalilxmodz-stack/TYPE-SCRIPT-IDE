# TS Studio

**A free, open-source TypeScript IDE for Android. No ads.**

TS Studio is a lightweight Android IDE focused on TypeScript development. The application UI and all in-app messages are English.

## Current release: 0.2.0

### Editor

- CodeMirror 6 editor with TypeScript-aware syntax highlighting
- Expanded completion suggestions for TypeScript, JavaScript, built-ins, utility types, local declarations, and common snippets
- Context-aware member suggestions for \`console.\`, \`Math.\`, \`Array.\`, \`Promise.\`, and \`JSON.\`
- Bracket matching, automatic bracket closing, code folding, indentation, undo, and redo
- Eight editor themes: Midnight, One Dark, Dracula, Nord, Monokai, GitHub Light, Solarized Light, and Tokyo Night
- Bundled editor fonts: JetBrains Mono, Fira Code, IBM Plex Mono, Roboto Mono, Source Code Pro, Inconsolata, Space Mono, and System Monospace
- Adjustable font size and word wrapping
- Settings are saved locally on the device

### Project Explorer

- Nested folder tree backed by real directories in the Android app workspace
- Create files and folders
- Expand and collapse folders
- Rename or move files and folders
- Delete files and folders
- Multiple editor tabs with individual close buttons
- Unsaved-change confirmation before closing a tab
- Mobile explorer drawer optimized for narrow screens
- Files remain in the app-private workspace and are not uploaded

### Android builds

- Kotlin Android host
- Bundled offline editor assets and fonts
- ARM 32-bit (\`armeabi-v7a\`) and ARM 64-bit (\`arm64-v8a\`) APK outputs
- Universal APK
- GitHub Actions workflow for debug builds

## Planned

- TypeScript diagnostics and project-aware language services
- JavaScript/TypeScript execution runtime
- Integrated interactive terminal
- npm package and project configuration support
- Shared-folder import/export

Code execution is not available yet. The runtime will be designed and tested in a later milestone.

## Tech stack

- **Android host:** Kotlin
- **Editor:** CodeMirror 6
- **Editor build:** Vite
- **Android build:** Gradle + Android Gradle Plugin
- **CI:** GitHub Actions

The editor assets and fonts are bundled into the APK and served locally through AndroidX WebViewAssetLoader on the reserved HTTPS app-assets origin. No external server is required to load the editor. The project does not include advertising or analytics SDKs.

## Build locally

Requirements:

- JDK 17
- Android SDK Platform 35 and Android Build Tools 35
- Gradle 8.9
- Node.js 20 or newer

Build the editor assets:

\`\`\`bash
cd editor
npm install
npm run build
cd ..
\`\`\`

Build the Android application:

\`\`\`bash
gradle assembleDebug
\`\`\`

APK files are generated in \`app/build/outputs/apk/debug/\`.

## GitHub Actions

The **Android APK** workflow runs on pushes to \`main\`, pull requests, and manual dispatches. It builds the editor, assembles Android APKs, and uploads them as a workflow artifact.

Open the repository's **Actions** tab, select **Android APK**, and download the artifact from a successful run.

## License

MIT. See [LICENSE](LICENSE).
