/* Open source parts in this app, shown under Settings, About. THIRD_PARTY.md says the same. */
'use strict';
const PARTS = [
  ['Reading text', [
    {"name": "tesseract.js", "version": "5.1.1", "use": "Runs the text reader inside your browser.", "licence": "Apache License 2.0", "link": "https://github.com/naptha/tesseract.js", "text": "tesseract"},
    {"name": "tesseract.js-core (Tesseract OCR)", "version": "5.1.1", "use": "The engine that recognises the letters. It includes Leptonica, libtiff, libpng, libwebp, zlib and the Independent JPEG Group library.", "licence": "Apache License 2.0, and a licence for each library", "link": "https://github.com/naptha/tesseract.js-core", "text": "tesseract-core-libraries"},
    {"name": "Tesseract language data", "version": "4.0.0 best_int", "use": "Knowledge of English, Tamil, Hindi, Telugu, Kannada, Malayalam, Marathi, Bengali, Gujarati and Punjabi.", "licence": "Apache License 2.0", "link": "https://github.com/naptha/tessdata", "text": "tesseract"},
    {"name": "GlyphLessFont", "version": "1.0", "use": "Invisible letters behind a scan, so its text can be searched.", "licence": "Apache License 2.0", "link": "https://github.com/tesseract-ocr/tesseract", "text": "tesseract"},
    {"name": "Small helpers in tesseract.js", "version": "", "use": "idb-keyval, wasm-feature-detect, bmp-js, zlib.js, regenerator-runtime, is-url, buffer, ieee754 and base64-js.", "licence": "Apache 2.0, MIT and BSD 3-Clause", "link": "https://github.com/naptha/tesseract.js/blob/v5.1.1/package.json", "text": "tesseract-js-libraries"}
  ]],
  ['Working with PDF files', [
    {"name": "PDF.js", "version": "4.10.38", "use": "Opens and shows PDF files. By Mozilla.", "licence": "Apache License 2.0", "link": "https://github.com/mozilla/pdf.js", "text": "pdfjs"},
    {"name": "Parts inside PDF.js", "version": "", "use": "core-js 3.39.0, OpenJPEG and Adobe CMap files, for older browsers, JPEG 2000 pictures and Asian text.", "licence": "MIT, BSD 2-Clause and BSD 3-Clause", "link": "https://github.com/mozilla/pdf.js/tree/v4.10.38/external", "text": "pdfjs-libraries"},
    {"name": "Foxit and Liberation Sans fonts", "version": "as shipped with PDF.js 4.10.38", "use": "Show PDF files that do not carry their own fonts.", "licence": "BSD 3-Clause (Foxit) and SIL Open Font License 1.1 (Liberation)", "link": "https://github.com/mozilla/pdf.js/tree/v4.10.38/external/standard_fonts", "text": "standard-fonts"},
    {"name": "pdf-lib", "version": "1.17.1", "use": "Edits, joins and splits PDF files. It includes pako, UPNG, standard-fonts and tslib.", "licence": "MIT License, with MIT, Zlib and 0BSD parts", "link": "https://github.com/Hopding/pdf-lib", "text": "pdf-lib"},
    {"name": "node-forge (Forge)", "version": "1.7.0", "use": "Signs with a certificate file and checks signatures.", "licence": "BSD 3-Clause License (chosen from BSD or GPL 2.0)", "link": "https://github.com/digitalbazaar/forge", "text": "node-forge"}
  ]],
  ['Letters and logo', [
    {"name": "Anek Latin", "version": "1.003", "use": "The letters you read in this app.", "licence": "SIL Open Font License 1.1", "link": "https://github.com/EkType/Anek", "text": "anek"},
    {"name": "Dancing Script", "version": "2.001", "use": "Typed signature and handwriting style.", "licence": "SIL Open Font License 1.1", "link": "https://github.com/googlefonts/DancingScript", "text": "dancing-script"},
    {"name": "Great Vibes", "version": "1.103", "use": "Typed signature style.", "licence": "SIL Open Font License 1.1", "link": "https://github.com/googlefonts/great-vibes", "text": "great-vibes"},
    {"name": "Caveat", "version": "2.000", "use": "Typed signature style.", "licence": "SIL Open Font License 1.1", "link": "https://github.com/googlefonts/caveat", "text": "caveat"},
    {"name": "Exo 2", "version": "", "use": "Letter shapes drawn in the logo. The font itself is not in the app.", "licence": "SIL Open Font License 1.1", "link": "https://github.com/googlefonts/Exo-2.0", "text": "exo-2"}
  ]]
];
