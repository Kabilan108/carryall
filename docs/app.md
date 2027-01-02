# Phone app notes

[Android release builds](android-release.md) covers signed APKs and updates. [Server behavior](behavior.md) covers the upload protocol, versions, search and expiry. [Android development](android-dev.md) explains how to start a checkout and connect an emulator.

## Android demos for 0.2.0

These recordings use sample data on a Pixel emulator. The install walkthrough uses earlier Preview builds to show an in-place upgrade.

- [Swipe between machines, switch tabs and change the machine order](android-demos/gallery.mp4)
- [Inspect a file, scroll by date, upload and delete](android-demos/interactions.mp4)
- [Share from Files, return while uploading and cancel a second share](android-demos/share.mp4)
- [Install from the web and update with a transfer in the queue](android-demos/install-update.mp4)

## Sharing into Carryall

Build this first. From Android's share menu, send a link, text or a batch of files or photos to Carryall, even when the app is closed.

- Send a new item by default. Offer Keep and, for files, a new alias or an explicit update. Creating an alias works like `carry put --as`. If someone already uses that name, show what it points to. Never turn a clash into an update automatically. Updating by alias follows `carry put --update`.
- Save a share before acknowledging it to Android. A second share can arrive while the first is still uploading. Reopening the app from Recents must not send either one twice.
- After Upload accepts a share from another app, return to that app while Android continues the transfer. Keep the confirmation open on errors. Adding files inside Carryall stays in Carryall.
- Keep uploads running when the screen locks, the user switches apps or they swipe Carryall away from Recents. Show progress and cancellation in an Android notification. Keep retry and cancel available in the app.
- Persist access to the source, the target and the upload ID. If Android only grants temporary access, stream the file into private storage before accepting it. Report insufficient space and clean up temporary files after completion or cancellation.
- After process death, check the server's stored offset and resume the same upload when Android allows it. After a force-stop, wait for the user to reopen the app. Never resume against different contents or a different server.

## Browsing and saving

The app opens in Black. On Android 12 and later, tap the gear beside Carryall and choose Material You to use Android’s colors and follow light and dark mode. The choice is saved on this device.

- Show Recent and Kept as a thumbnail grid grouped by day. Search opens the version that matched and highlights the match.
- Start with nothing selected. Picking a file opens a drawer over the grid. Pull it up for details. Pull down to go back to the preview, then again to dismiss it. Dragging the details or an unzoomed picture moves the drawer too. Keep Delete, View and Download within thumb reach at the bottom. Use a red icon for Delete and always ask first.
- Fit the drawer to the details when a file has no preview. Keep actions at the bottom.
- Show a larger image preview in the drawer. Play recordings and videos there too.
- Drag a handle along the right edge to scroll by day. It is a thin mark until the grid scrolls. Show the day under the thumb as it moves.
- Filter by machine and by who added the file. Use the server's `deviceKinds` to choose machine icons.
- Swipe left or right across the gallery to select the next or previous visible machine. Stop at either end. Keep All first and let Settings change the order of the other machines on this device. Slide the selection between Recent and Kept, respecting reduced motion.
- Preview text, PDFs and the contents of folders and archives. Format CSV and Markdown as on the page. Save folders as their archives.
- Copy a link, share a file through Android, save it locally or open it in another app. Verify the download against the version's SHA-256 before handing it off.

## Installing and updating

Use Carryall Preview for feature tests on a personal phone. Dev and Preview refuse to open the installer for the live Carryall package, even if the file has been renamed. See [Android release builds](android-release.md) for the signing and distribution rules.

Download the first APK from the Carryall web page. Once installed, Carryall can also open an APK in Android's installer. If Android blocks installs from Carryall, explain how to allow them before downloading the APK. Offer to open Settings. Return to Carryall and tap Update in the banner or View in the file drawer again. Android asks for confirmation. You can turn the permission off afterward.

Publish signed releases with `carry put --update carryall-app --keep`. Name each file `carryall-<version code>.apk`, such as `carryall-12.apk`. Check for updates without downloading the APK. The app reads the version code from the newest version's name and offers it only when it is newer and the ETag on `/carryall-app/latest` is that version's SHA-256. Development builds never offer updates. Dismissing an update hides that build until the app restarts. Check the downloaded hash, package ID, version code and signing certificate before opening the installer. Preserve local data across updates.

## Implementation and checks

Use React Native with Expo development builds in `apps/mobile`. Reuse `packages/contracts`, the Effect client and its React atom bindings. Keep shared behavior in `packages/client`. Kotlin handles Android file access, streaming and the lifetime of background work. Keep file bytes out of JavaScript.

1. **Prove uploads and worktree isolation.** Share a real file, lock the screen, interrupt the upload, recover it and check the resulting hash. Exercise the same flow with the app dismissed. Run two checkouts side by side with separate servers, data, Metro ports and emulator storage. Reuse a development APK when native inputs and CPU architecture match.
2. **Build the full app.** Exercise sharing, browsing, search, previews and downloads against the checkout's sample data. Cover alias conflicts, overlapping shares and matches in older versions. Measure startup, scrolling, preview latency and memory during large transfers on repeatable fixtures.
3. **Verify the release.** Record a captioned emulator demo of the first install from the web page and an in-place update with data preserved. Test background transfers, storage and Tailscale on a physical device. Repeat performance checks with a release build.

Use isolated development servers and test APKs for these checks. Keep development builds off the release alias.

## Later

- Over-the-air updates, if confirming each install gets annoying.
- The app on the iPad, mainly for browsing. The page isn't used there. Until then, an iPad Shortcut could add files.
