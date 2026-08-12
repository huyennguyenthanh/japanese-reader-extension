# Architecture & Data Flow

## 1. Goal

This is a minimal Chrome Extension for reading Japanese text on web pages.

Current V1 responsibilities:

- Select Japanese text on any HTTP/HTTPS page.
- Show a small `あ` action button beside the selection.
- Generate deterministic furigana locally with Kuromoji.
- Translate Japanese → Vietnamese with Chrome Translator API.
- Render both results in one lightweight tooltip/card.
- Keep the card until the user clicks elsewhere, selects different text, or presses `Escape`.

The extension no longer depends on Ollama, a local HTTP server, cloud translation APIs, or a background service worker.

---

## 2. Final Architecture

```mermaid
flowchart TD
    A[Japanese Web Page] -->|User selects text| B[content.js]

    B --> C[Selection Validation]
    C -->|Valid Japanese <= 500 chars| D[Show あ button]

    D -->|User clicks あ| E1[Kuromoji]
    D -->|User clicks あ| E2[Chrome Translator API]

    E1 -->|tokens + readings| F[Furigana Renderer]
    E2 -->|Vietnamese translation| G[Translation Renderer]

    F --> H[JP Reader Card]
    G --> H

    I[vendor/kuromoji.js] --> E1
    J[dict/*.dat.gz] --> E1
    K[style.css] --> H
```

Core principle:


- Kuromoji          = authoritative Japanese reading / furigana
- Chrome Translator = Japanese -> Vietnamese translation
- content.js        = lifecycle + orchestration + rendering
- style.css         = visual presentation only


---

## 3. File Structure

```text
jp-reader-extension/
├── manifest.json
├── content.js
├── style.css
│
├── vendor/
│   ├── kuromoji.js
│   └── KUROMOJI-LICENSE.txt
│
└── dict/
    ├── base.dat.gz
    ├── cc.dat.gz
    ├── check.dat.gz
    ├── tid.dat.gz
    ├── tid_map.dat.gz
    ├── tid_pos.dat.gz
    ├── unk.dat.gz
    └── ...
```

There is no required `background.js` in the current architecture.

---

## 4. Responsibilities by File

### `manifest.json`

Loads the extension into HTTP/HTTPS pages.

```text
manifest.json
  ├─ load vendor/kuromoji.js
  ├─ load content.js
  ├─ load style.css
  └─ expose dict/*.dat.gz to Kuromoji
```

Current architecture does not require:

- `background.service_worker`
- `host_permissions` for `127.0.0.1`
- Ollama permissions
- external translation API permissions

The extension currently targets Chrome 138+ because of Chrome Translator API availability.

### `content.js`

Owns almost all runtime behavior:

```text
Selection handling
      ↓
Kuromoji reading
      ↓
Chrome translation
      ↓
Card rendering
      ↓
Card lifecycle / cache
```

Main responsibilities:

- Detect Japanese selection.
- Validate selected text.
- Track selection position.
- Show/hide the `あ` button.
- Cache the Kuromoji tokenizer.
- Cache the Chrome Translator instance.
- Start Kuromoji before the user clicks when possible.
- Start translation immediately when the user clicks `あ`.
- Render furigana first.
- Patch Vietnamese translation into the same card later.
- Reject stale asynchronous results.
- Keep one previously rendered result as a tiny cache.

### `style.css`

Owns visual presentation only

### `vendor/kuromoji.js`

Bundled Kuromoji runtime.

No CDN and no remote JavaScript are required.

### `dict/*.dat.gz`

Kuromoji dictionaries loaded locally by:

```js
chrome.runtime.getURL("dict")
```

---

## 5. Selection Data Flow

```mermaid
sequenceDiagram
    actor U as User
    participant P as Web Page
    participant C as content.js
    participant K as Kuromoji

    U->>P: Select Japanese text
    P->>C: mouseup
    C->>C: window.getSelection()
    C->>C: validate text + range

    alt valid Japanese selection
        C->>K: analyzeReading(text)
        Note over C,K: Precompute reading before user clicks
        C->>C: save selectedText + selectedRect
        C->>P: show あ beside selection
    else invalid / empty selection
        C->>P: hide reader
    end
```

---

## 6. Analyze / Translate Data Flow

When the user clicks `あ`, reading and translation are treated as separate tasks.

```mermaid
sequenceDiagram
    actor U as User
    participant C as content.js
    participant K as Kuromoji
    participant T as Chrome Translator
    participant UI as Card

    U->>C: click あ

    par Start translation immediately
        C->>T: translateJapanese(text)
    and Reuse/precompute Kuromoji
        C->>K: pendingReadingPromise or analyzeReading(text)
    end

    K-->>C: tokens + readings
    C->>UI: render furigana
    C->>UI: show "Đang dịch..."

    T-->>C: Vietnamese translation
    C->>UI: replace loading with translation
```

Important UX property:

```text
Kuromoji does NOT wait for translation.
```

The card can therefore appear with furigana first while translation is still running.

---

## 7. Kuromoji Data Flow

Input:

```text
暗号資産を使って支払います
```

Kuromoji tokenizes the text:

```text
surface_form + reading
```

Internal normalized representation:

```js
{
  tokens: [
    { surface: "暗号", reading: "あんごう" },
    { surface: "資産", reading: "しさん" },
    ...
  ]
}
```

Kuromoji normally returns readings in Katakana, so `content.js` converts Katakana → Hiragana.

---

## 8. Chrome Translator Data Flow

Translator instance is lazily initialized and cached:

```text
translatorPromise
      │
      ├─ already exists -> reuse
      │
      └─ missing -> Translator.create(...)
```

Configuration:

```js
{
  sourceLanguage: "ja",
  targetLanguage: "vi"
}
```

Translation call:

```js
translator.translate(text)
```

The extension does not directly call an external translation URL.

Chrome may download the required language model/language pack when it is first needed; that download is managed by Chrome rather than by extension HTTP code.

---

## Security / Privacy Surface

Current extension-side architecture intentionally minimizes privileges:


- No Ollama
- No localhost HTTP API
- No cloud translation API key
- No background service worker required
- No cookies permission
- No history permission
- No tabs permission
- No clipboard permission
- No webRequest permission
- No remote JavaScript


Runtime Japanese parsing is performed by bundled Kuromoji.

Translation is requested through Chrome's built-in Translator API rather than through extension-managed network requests.

---
