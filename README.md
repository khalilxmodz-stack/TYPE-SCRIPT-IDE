# TS Studio

**A free, open-source TypeScript IDE for Android. No ads.**

TS Studio is a lightweight Android IDE focused on TypeScript development. The application UI and all in-app messages are English.

## Current release: 0.5.0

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

### Embedded Node.js runtime (0.5.0)

- Native Node.js 24 runtime (`libnode.so`) embedded in the APK
- Dedicated Android native thread with a local command/event bridge
- Node worker thread for each project entry and npm task
- Node core APIs: `fs`, `path`, `http`, `https`, `crypto`, `process`, `Buffer`, timers and streams
- CommonJS, ES modules and built-in TypeScript type stripping for `.ts`, `.cts` and `.mts`
- Bundled npm 11 CLI with `install`, `uninstall`, `list`, and `run`
- Interactive `process.stdin` line input with an EOF control
- `npm run` for direct Node.js scripts and installed JavaScript package binaries
- Live console, stdin, and npm output in the IDE Output panel
- TypeScript language-service diagnostics while editing, including syntax/type errors and unused-code warnings
- CodeMirror error underlines, warning underlines, gutter markers, and diagnostic counts
- Separate 32-bit ARMv7 and 64-bit ARM64 native binaries

TS Studio 0.4.0 embeds the native Node.js runtime (`libnode.so`) from the full `nodejs-mobile` 24.22.1-0 build. Node runs in an Android native thread, and each project entry runs in a Node worker thread. It exposes Node APIs including `fs`, `path`, `http`, `https`, `crypto`, `process` and `Buffer`. Node 24 type stripping is available for supported `.ts`, `.cts` and `.mts` files.

The bundled npm 11 CLI supports `install`, `uninstall`, `list` and an in-process `run` implementation. `npm run` resolves a single Node.js entry point or an installed JavaScript package binary, runs it in a worker thread and sets common `npm_lifecycle_*` environment variables. The output panel also sends typed lines to `process.stdin` and can close the stream with EOF.

Live editor diagnostics use the TypeScript language service for the current project files and installed declaration files that can be resolved from the workspace. A small Node-global declaration set is included because the mobile runtime does not ship `@types/node` by default. The runtime requires Android API 24 or later (Android 7.0).

## Platform limitations

- Android 7.0 (API 24) or newer is required by the embedded Node.js mobile build.
- `child_process.spawn()` and `child_process.fork()` are not supported by this Android embedding.
- npm installs use `--ignore-scripts`. `npm run` supports one direct Node command or an installed JavaScript binary; shell chains (`&&`, `;`, pipes, redirects), shell built-ins, and scripts that spawn other processes are not supported.
- Native addons need prebuilt Android binaries and compatible N-API.
- The type checker provides TypeScript language-service diagnostics with bundled Node globals, not the full `@types/node` declaration suite.
- One native Node.js runtime is started per app process; project programs run in worker threads and can be stopped from the IDE.
- Long-running backend servers may be suspended or terminated when Android backgrounds the app. A foreground-service mode is a future milestone.

## Planned

- Full terminal history, multiline stdin, and command completion
- Complete Node.js typings and richer project-wide module resolution
- Foreground-service mode for long-running backend servers
- Shared-folder import/export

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
- Android SDK Platform 35, Android Build Tools 35, NDK 27.3.13750724 and CMake 3.22.1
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
