# TRIVISTA Scan

A free document scanner that runs in the phone's browser. No account and no page limit. Every photo is processed and kept on your own phone or computer.

**Open it: https://triumphgcsp.github.io/TRIVISTAscan/**

- Camera with automatic capture, or choose many photos at once
- Finds the paper, trims everything outside it, straightens tilted and curved pages
- Removes fingers at the page edge, shadows and dull paper colour
- Book mode splits an open book into two pages; ID card mode; whiteboard mode
- Adjust corners, change the look, rotate, erase marks, move, delete
- Reads text in English, Tamil, Hindi, Telugu, Kannada, Malayalam, Marathi, Bengali, Gujarati and Punjabi
- Saves searchable PDF (optional password), JPG, Word or plain text

## Privacy and disclaimer

- Photos, pages, text and files are processed and stored only in the browser on the user's own device. They are not uploaded, copied or kept on any server.
- No advertising, analytics or cookies.
- The app itself is downloaded from GitHub Pages. Like any web host, GitHub may record visitor details such as IP addresses. Scans are not part of that.
- There is no backup. Clearing the site's browser data deletes the scans, and they cannot be recovered. Users are responsible for saving their own copies.
- Automatic results can contain mistakes. The app is free and comes without any guarantee.

## Limits

- The number of pages is limited only by the free space on the device.
- Writing hidden under a finger is not in the photo, so it cannot be brought back.
- Clearing the site's data in the browser deletes the scans. Save important ones as PDF.

## Working on it

Plain HTML, CSS and JavaScript with no build step. Serve the folder with any web server, for example `python3 -m http.server`. Raise `VERSION` in `sw.js` with every release so that phones pick up the new files.

| File | What it does |
| --- | --- |
| `js/imaging.js` | Page finding, straightening, finger removal, clean-up |
| `js/files.js` | PDF, ZIP and Word writers |
| `js/store.js` | Storage on the phone |
| `js/app.js` | Screens, camera, text reading |

Third-party parts are listed in `THIRD_PARTY.md`.
