# TS Studio

**A free, open-source TypeScript IDE for Android. No ads.**

TS Studio is a lightweight Android IDE focused on TypeScript development. The application UI and all in-app messages are English.

## Current development version: 0.8.0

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

### TypeScript project compiler and intelligence (0.8.0)

- Whole-project TypeScript checks using the TypeScript Compiler API
- Reads `tsconfig.json`, including inherited configs, compiler options and include/exclude patterns
- Resolves relative imports across multiple TypeScript source files
- Builds JavaScript output into the protected workspace `dist/` directory
- Toolbar actions: Check Project (F6) and Build Project (F7)
- Go to Definition (F12) and Find References (Shift+F12) for project symbols
- Project diagnostics include source file, line, column and TypeScript diagnostic code
- Node.js resolves the workspace root through `realpath`, preventing false path-boundary errors from Android symlink paths

### Git integration (0.8.0)

- Bundled pure-JavaScript isomorphic-git runtime; Git operations run in a dedicated Node.js Worker.
- Initialize repositories, inspect working-tree status, stage and unstage changes, commit, view history, list branches and checkout branches.
- Add/list/remove HTTPS remotes; clone, fetch, fast-forward-only pull and push.
- Personal Access Tokens are passed to a single operation and are not persisted in the project.
- `node_modules/` is excluded from TS Studio's Git status/staging view.
- SSH remotes, Git submodules and Git LFS are not supported in this mobile Git integration.

### Project transfer and backups (0.7.0)

- Import a complete project folder or ZIP archive through Android Storage Access Framework (SAF)
- Export project ZIP files and create or restore backups in a user-selected location
- Link a shared folder and persist its read/write permission across app restarts
- Manually import from and export to the linked shared folder
- Imports are staged before activation while preserving the workspace directory used by Node.js
- ZIP extraction rejects absolute paths, traversal segments, duplicate files and unsafe names
- Transfers are streamed with limits of 128 MB per file, 512 MB total and 30,000 entries
- node_modules, .git and .tsstudio are excluded; run npm install or npm ci after importing when required

Shared-folder access synchronizes copies between the selected Android document folder and the app-private Node.js workspace. It is not a direct filesystem mount. Export updates matching files and folders but does not delete unrelated content already present in the shared folder.

### Android builds

- Kotlin Android host
- Bundled offline editor assets and fonts
- ARM 32-bit (\`armeabi-v7a\`) and ARM 64-bit (\`arm64-v8a\`) APK outputs
- Universal APK
- GitHub Actions workflow for debug builds

### Embedded Node.js runtime (0.7.0)

- Native Node.js 24 runtime (`libnode.so`) embedded in the APK
- Dedicated Android native thread with a local command/event bridge
- Node worker thread for each project entry and npm task
- Node core APIs: `fs`, `path`, `http`, `https`, `crypto`, `process`, `Buffer`, timers and streams
- CommonJS, ES modules and built-in TypeScript type stripping for `.ts`, `.cts` and `.mts`
- Bundled npm 11 CLI (install, ci, uninstall, list, run, start, update and outdated) with `install`, `uninstall`, `list`, and `run`
- Interactive project terminal with persistent command history (last 100 entries), quoted arguments, and multiline input
- Built-in commands: `help`, `pwd`, `ls`, `cd`, `cat`, `run`, `stop`, and `npm`
- Multiline `process.stdin` input: Enter adds a line and Ctrl+Enter sends the buffer; EOF closes stdin
- `npm run` for direct Node.js scripts and installed JavaScript package binaries
- Optional Android foreground-service mode with an ongoing notification and a Stop server action
- Live console, terminal, stdin, and npm output in the IDE Terminal panel
- TypeScript language-service diagnostics, IntelliSense completions, and hover information
- Bundled official `@types/node` 24.19.5 declarations and TypeScript standard-library declarations
- CodeMirror error underlines, warning underlines, gutter markers, and diagnostic counts
- Separate 32-bit ARMv7 and 64-bit ARM64 native binaries

TS Studio 0.7.0 embeds the native Node.js runtime (`libnode.so`) from the full `nodejs-mobile` 24.22.1-0 build. Node runs in an Android native thread, and each project entry runs in a Node worker thread. It exposes Node APIs including `fs`, `path`, `http`, `https`, `crypto`, `process` and `Buffer`. Node 24 type stripping is available for supported `.ts`, `.cts` and `.mts` files.

The bundled npm 11 CLI supports install, ci, uninstall, list, run, start, update and outdated. Install operations keep lifecycle scripts disabled for safety; packages requiring native build scripts need a compatible prebuilt Android binary. `npm run` resolves a single Node.js entry point or an installed JavaScript package binary, runs it in a worker thread and sets common `npm_lifecycle_*` environment variables. The output panel also sends typed lines to `process.stdin` and can close the stream with EOF.

Live diagnostics and IntelliSense use the TypeScript language service, the official `@types/node` 24.19.5 declarations matching the embedded Node.js 24 runtime, and bundled TypeScript standard-library files. Installed project declaration files are indexed from `node_modules`; completions and hover information come from the TypeScript language service.

The terminal is a project-scoped command environment, not a general POSIX shell. It supports the documented workspace commands and npm operations, but it does not provide shell pipes, redirection, shell built-ins, or `child_process` spawning because those process APIs are unavailable in this Android embedding. While a Node.js program is running, multiline input is forwarded to `process.stdin`.

Background mode is user-initiated and uses an Android `specialUse` foreground service with a persistent notification. Android 13 and later require notification permission for this in-app flow. The Stop server notification action stops the Node.js worker. Android may still stop a process after a force-stop, reboot, or manufacturer-specific task management; foreground-service mode is not an absolute uptime guarantee. Google Play distribution requires the special-use foreground-service declaration and its use-case review.

The runtime requires Android API 24 or later (Android 7.0).

## Platform limitations

- Android 7.0 (API 24) or newer is required by the embedded Node.js mobile build.
- `child_process.spawn()` and `child_process.fork()` are not supported by this Android embedding.
- npm installs use `--ignore-scripts`. `npm run` supports one direct Node command or an installed JavaScript binary; shell chains (`&&`, `;`, pipes, redirects), shell built-ins, and scripts that spawn other processes are not supported.
- Project import/export and backups are limited to 128 MB per file, 512 MB total and 30,000 entries. node_modules, .git and .tsstudio are excluded from ZIP and shared-folder transfers.
- Native addons need prebuilt Android binaries and compatible N-API.
- Foreground-service mode is best-effort Android process protection, not a replacement for server hosting or an uptime guarantee.
- Special-use foreground-service declarations are subject to Android and Google Play policy review.

## Planned

- Interactive Node.js debugger with breakpoints, pause, resume and step controls
- Git integration, source-control status, commit history and branch operations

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
