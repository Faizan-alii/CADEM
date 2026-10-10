# Development Setup

## Environment (confirmed on the developer PC during Phase 00)

- Windows 64-bit, Node.js v22.23.1, npm 10.9.8, Git 2.46.0, VS Code 1.137.0
- Phone: Android 11 with Expo Go supporting SDK 57
- Project location: `E:\Projects\CADEM`

## Project creation

Generated with `create-expo-app` using the default template pinned to SDK 57
(`--template default@sdk-57`), because the SDK must match the phone's Expo Go.
The template's `reset-project` script was then run (delete mode) to remove the example code,
and its npm script entry was removed.

## Core versions in the lockfile

expo 57.0.27, react-native 0.86.3, typescript 6.0.3, react 19.2.3

## Daily workflow

1. Open `E:\Projects\CADEM` in VS Code.
2. In the VS Code terminal: `npx expo start`
3. Scan the QR code with Expo Go (phone and PC on the same Wi-Fi).

## Known risks (not yet tested on the developer PC)

- The Windows network profile is "Public"; the firewall may block the phone from reaching the dev server.
  Do not disable the firewall. Fallback to try: `npx expo start --tunnel`.
- Keep Expo Go from auto-updating; its supported SDK must stay 57 while the project is on SDK 57.
- C: drive has limited free space; the npm cache is on C:.
