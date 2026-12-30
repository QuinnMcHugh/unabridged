# Unabridged

An ad-free dictionary for the iPhone home screen. It shows *Webster's Revised
Unabridged Dictionary* (1913), follows each entry with a labeled modern
definition (shown alone for words the book lacks), and works offline.

- Search as you type, with "did you mean" suggestions for misspellings
- Recent words and favorites, stored only on the device
- No accounts, tracking or build step: `site/` is plain HTML, CSS and JavaScript

## Put it on your phone

1. GitHub Pages publishes `main` at <https://quinnmchugh.github.io/unabridged/site/>.
   Any other static host works too; `netlify.toml` has the settings for Netlify.
2. Open the address in Safari, tap Share, then **Add to Home Screen**.
3. Open it from the home screen and leave it open until "Saving for offline
   use" disappears (about 22 MB).

## Work on it

    npm start      # http://localhost:8000
    npm test

After changing anything in `site/`, run `python3 tools/stamp.py`. Without it,
phones keep the old version. Updates appear the second time the app is opened.

## Rebuild the dictionary data

Only needed to change how entries are extracted. Requires Python 3 and PyYAML.

    git clone https://github.com/rickysarraf/gcide sources/gcide
    git clone https://github.com/globalwordnet/english-wordnet sources/wordnet
    git -C sources/gcide checkout aa51939e3b6b2dc8a7941dc3a6c1337be6591054
    git -C sources/wordnet checkout 31eff7383c1e4e23e795047ee6ffa5299cc21155
    python3 tools/build_data.py sources/gcide sources/wordnet
    python3 tools/stamp.py

GCIDE mixes the 1913 text with later additions. The build keeps only paragraphs
credited to the 1913 book or its supplement. Where an editor amended a 1913
paragraph, the amended version is all that exists, so a few modern remarks remain.

## Licenses

The 1913 book is in the public domain. The GCIDE transcription is GPL 2 or later,
and Open English WordNet is CC BY 4.0. See `licenses/`.
