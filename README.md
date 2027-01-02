# TRIVISTA Scan

A free document scanner, PDF editor and signing app that runs in the browser. No account and no page limit. Every file is processed and kept on your own phone or computer.

A product of TRIUMPHGCSP. Credits: SSTECH SALEM COMMERCIALS PRIVATE LIMITED. Contact: tamil@sstechsalem.com

**Open it: https://triumphgcsp.github.io/TRIVISTAscan/**

- Camera with automatic capture, or choose many photos at once
- Finds the paper, trims everything outside it, straightens tilted and curved pages
- Removes fingers at the page edge, shadows and dull paper colour
- Book mode splits an open book into two pages; ID card mode; whiteboard mode
- Adjust corners, change the look, rotate, erase marks, move, delete
- GPS photos for site inspection and survey work: latitude, longitude, accuracy, date, time and your own message under each photo, and a PDF report from the photos you choose
- Reads text in English, Tamil, Hindi, Telugu, Kannada, Malayalam, Marathi, Bengali, Gujarati and Punjabi
- Opens PDF files and keeps their pages sharp
- Edit: add text, replace a line, highlight, underline, strike out, draw, shapes, cover, pictures and logos, stamps, dates
- Sign: draw, type or photograph a signature, keep it on the device, place it on one or many pages
- Sign with a certificate file (.p12 or .pfx), and check certificate signatures in a PDF
- Merge, split, compress, photos to PDF, PDF to photos, page numbers, optional watermark (off unless the user adds one), AES-256 password
- Folders, favourites, search, dark mode, and a backup file the user keeps
- Saves searchable PDF, JPG, Word or plain text

## Privacy and disclaimer

The full disclaimer and terms of use are in the app, under Settings and at the foot of the home screen.

- Photos, pages, text and files are processed and stored only in the browser on the user's own device. They are not uploaded, copied or kept on any server.
- Location is used only while the GPS photo camera is open and allowed. It is printed on the photo, kept on the device and not sent to any map or address service.
- No advertising, analytics or cookies.
- The app itself is downloaded from GitHub Pages. Like any web host, GitHub may record visitor details such as IP addresses. Files are not part of that.
- Saved signatures stay in the browser. A certificate file and its password are used once and are not stored.
- There is no automatic backup. Clearing the site's browser data deletes the scans, and they cannot be recovered. Users are responsible for saving their own copies.
- Automatic results can contain mistakes. The app is free and comes without any guarantee.

## Protection

- Only this app's own address can supply code or receive connections. Text can never become page code, and the app refuses to run inside another site.
- Every app file has a SHA-256 fingerprint. A file that was changed or half downloaded is refused and the last good version goes on working.
- App lock (optional, in Settings) encrypts files on the device with AES-256-GCM. The key comes from the password with PBKDF2, 600,000 rounds, and is never stored.
- A fingerprint step (optional, WebAuthn PRF) makes a stolen password useless alone. A recovery code for paper opens the files if the password is lost. Wrong tries bring a growing wait on the lock screen; someone who copies the stored data is held back only by the encryption.
- Backups can have a password (same methods). A changed or cut-off backup is refused, and a backup never replaces a scan that is already there.
- Limits: this cannot protect against a device that is itself infected, a stolen password, or someone who takes over the GitHub account that publishes the app. Turn on two-factor login there.

Before every release run `node tools/seal.mjs`. Report a weakness: see SECURITY.md.

## Limits

- The number of pages is limited only by the free space on the device.
- Auto crop follows the edge of the paper, not tables or writing. White paper on white paper has a faint edge; where none can be seen, the page is kept up to the end of the photo and marked "check crop". A strip of a sheet below can then remain.
- A corner that is folded or curled up shows what lies under it. The app does not redraw it.
- Pages are turned upright by their writing (Latin letters, numbers, Tamil, Hindi, Telugu, Kannada, Malayalam, Bengali). Handwriting, drawings and nearly empty pages may need the Rotate button.
- Writing hidden under a finger is not in the photo, so it cannot be brought back.
- Clearing the site's data in the browser deletes the files. Save important ones as PDF or make a backup.
- Replacing text covers the old line and prints a new one on top; it does not rewrite the PDF's own text. A page with a cover is saved as a picture, so that what is hidden is really gone.
- PDF pages that are only a photo of paper can be cleaned like a scan with one tap, and put back later. Pages with real text are left alone unless you ask. Cleaned pages need their text read again to be searched.
- Dark spots and shadows at the page edges are whitened. Part of a neighbouring sheet that has print on it can remain. Writing that a black spot fully covers cannot be brought back.
- File names come from the title on the first page, read on the device. Without a clear title the date name stays. Names typed by hand are changed only when asked. Hard to read pages are tried in Tamil too.
- GPS photos show what the phone reports. A reading older than 30 seconds is not used, one rougher than 50 metres is marked approximate with fewer decimals, and a photo without a reading says so. The browser cannot tell whether a phone's place or clock was faked, so these photos are not certified proof or a land survey. Photos from the gallery get no place or time.
- Redo, in a file's menu, runs crop, cleaning and naming again from the stored photos. Crops and marks made by hand stay.
- Sharing opens the device's own list of apps with the file attached. Word and ZIP files are saved first where the browser cannot attach them.
- Locked PDFs are opened as pictures. Crop, clean-up and erase turn a PDF page into a picture first.
- A drawn or typed signature is an electronic signature, not a certified one. Checking a certificate signature shows whether the file changed and which name the certificate gives. It does not check the issuer's trust or cancelled certificates.
- Certificates on USB tokens cannot be used from a browser. Only RSA certificates work, and no outside time stamp is added.

## Working on it

Plain HTML, CSS and JavaScript with no build step. Serve the folder with any web server, for example `python3 -m http.server`. Raise `VERSION` in `sw.js` with every release so that phones pick up the new files.

| File | What it does |
| --- | --- |
| `js/imaging.js` | Page finding, straightening, finger removal, clean-up |
| `js/upright.js` | Reads which way up the writing is (small network trained on computer-made pages) |
| `js/files.js` | PDF, ZIP and Word writers |
| `js/store.js` | Storage on the phone |
| `js/items.js`, `js/edit.js` | Things placed on a page, the page editor, signatures and stamps |
| `js/site.js` | GPS photos: location, the strip under the photo, the report |
| `js/pdf.js` | Opening PDFs, joining them with scans, certificate signing and checking |
| `js/tools.js` | Saving, PDF tools, watermark, settings, backup |
| `js/app.js` | Screens, camera, text reading |

Third-party parts are listed in `THIRD_PARTY.md`.

## Copyright and reuse

Copyright © 2027 TRIUMPHGCSP. All rights reserved. This code is public to read, but it is not open source. Reuse needs written permission from tamil@sstechsalem.com and a visible credit: "Based on TRIVISTA Scan by TRIUMPHGCSP". Third-party parts stay under their own licences. See `LICENSE`.
