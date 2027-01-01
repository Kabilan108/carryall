# Phone app notes

What the phone app should do, collected while building the page. Nothing here is built yet. Start once the server and page have settled. `behavior.md` covers how the server works.

## Decided

- React Native, Android first. It reuses `packages/contracts` and `packages/client`. Anything a second client needs goes there, not in the app.
- **Sharing in** matters most. Carryall is in Android's share menu, for files, photos, links and text.
- **Names.** The share sheet can set a name, like `--as` and `--update` in `carry`. The page doesn't need this.
- **File details are a drawer.** Pull it up to open and down to put away. It never takes you to another screen. Delete, View and Download sit at the bottom, within reach of a thumb. Delete is a red icon and always asks first.
- **Nothing is selected** until you pick something.
- **Folders and archives list what is in them**, and CSV and Markdown show formatted, as on the page. The logic is in `packages/client`.
- **Bigger previews for images.** Recordings and videos play in the drawer.
- **Scrolling by day** works like Google Photos: a handle on the right edge that shows the day as you drag it.
- **Filters** by machine and by who added it, as on the page.
- **Icons for machines** come from the server's `deviceKinds`.
- **Installing APKs.** Pick an APK in Carryall and install it from there.
- **Updating itself.** Each build is uploaded with `carry put --update carryall-app --keep`. The app checks `/carryall-app/latest`, offers the new version and installs it. Android asks to confirm. Every build needs the same signing key.

## Later

- Over-the-air updates, if confirming each install gets annoying.
- The app on the iPad, mainly for browsing. The page isn't used there. Until then, an iPad Shortcut could add files.

## To work out

- Uploads that carry on when the app is in the background.
- How the app learns the version of the newest build without downloading it.
