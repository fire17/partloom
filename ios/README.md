# Partloom for iPhone and iPad

Safari's **Add to Home Screen** installs the web app, where you can import an STL. This Xcode project adds a native Files association. It loads the live studio and contains a local viewer for offline use. Each file opens read-only. The viewer accepts a single STL up to 15 MB and 250,000 triangles.

## Install a personal build

1. Use a Mac with Xcode and an Apple account. In the downloadable project, open Partloom.xcodeproj. When using a repository checkout, run `npm ci && npm run build && node scripts/ios.js` from the repository root first.
2. In **Signing & Capabilities** choose your team. Change the bundle identifier to a unique one if Xcode asks.
3. Connect and select your iPhone in Xcode, then choose **Run**. Apple requires a signed app for a physical device. For distribution to other people use an appropriate Apple distribution profile.
4. In Files, press and hold an STL and choose **Open With → Partloom**. Where available, **Get Info → Always Open With** lets you save that choice.

The project includes a simulator-only smoke test. See the iOS workflow for running it. To regenerate the Xcode project after changing project.yml, run `xcodegen generate` in this directory after building the offline bundle.
