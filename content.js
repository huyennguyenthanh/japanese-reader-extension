(() => {
  const MAX_SELECTION_LENGTH = 500;

  let selectedText = "";
  let selectedRect = null;
  let renderedText = "";

  let tokenizerPromise = null;
  let translatorPromise = null;
  let pendingReadingPromise = null;
  let activeRequestId = 0;

  // --------------------------------------------------
  // Root UI
  // --------------------------------------------------

  const root = document.createElement("div");
  root.id = "jp-reader-root";
  root.hidden = true;
  root.dataset.theme = "light";

  const actionButton = document.createElement("button");
  actionButton.id = "jp-reader-action";
  actionButton.type = "button";
  actionButton.textContent = "あ";

  const card = document.createElement("div");
  card.id = "jp-reader-card";
  card.hidden = true;

  root.append(actionButton, card);
  document.documentElement.appendChild(root);

  // --------------------------------------------------
  // Small DOM helpers
  // --------------------------------------------------

  function createElement(tag, className, text) {
    const element = document.createElement(tag);

    if (className) {
      element.className = className;
    }

    if (text !== undefined && text !== null) {
      element.textContent = String(text);
    }

    return element;
  }

  function clearCard() {
    card.replaceChildren();
  }

  function appendSectionTitle(container, text) {
    container.appendChild(
      createElement("div", "jp-reader-section-title", text)
    );
  }

  // --------------------------------------------------
  // Theme
  // --------------------------------------------------

  function addThemeToggle(container) {
    const button = createElement(
      "button",
      "jp-reader-theme-toggle",
      root.dataset.theme === "dark" ? "☀" : "☾"
    );

    button.type = "button";

    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();

      const isDark = root.dataset.theme === "dark";
      root.dataset.theme = isDark ? "light" : "dark";
      button.textContent = isDark ? "☾" : "☀";
    });

    container.appendChild(button);
  }

  // --------------------------------------------------
  // Japanese detection
  // --------------------------------------------------

  function containsJapanese(text) {
    return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
  }

  function containsKanji(text) {
    return /\p{Script=Han}/u.test(text);
  }

  // --------------------------------------------------
  // Kuromoji
  // --------------------------------------------------

  function getTokenizer() {
    if (tokenizerPromise) {
      return tokenizerPromise;
    }

    tokenizerPromise = new Promise((resolve, reject) => {
      if (typeof kuromoji === "undefined") {
        reject(new Error("Kuromoji runtime is not loaded"));
        return;
      }

      kuromoji
        .builder({
          dicPath: chrome.runtime.getURL("dict")
        })
        .build((error, tokenizer) => {
          if (error) {
            tokenizerPromise = null;
            reject(error);
            return;
          }

          resolve(tokenizer);
        });
    });

    return tokenizerPromise;
  }

  function katakanaToHiragana(text) {
    if (!text) {
      return "";
    }

    return text.replace(/[\u30A1-\u30F6]/g, (character) =>
      String.fromCharCode(character.charCodeAt(0) - 0x60)
    );
  }

  async function analyzeReading(text) {
    const tokenizer = await getTokenizer();
    const rawTokens = tokenizer.tokenize(text);

    return {
      tokens: rawTokens.map((token) => ({
        surface: token.surface_form,
        reading:
          token.reading && token.reading !== "*"
            ? katakanaToHiragana(token.reading)
            : ""
      }))
    };
  }

  // --------------------------------------------------
  // Chrome Translator API
  // --------------------------------------------------

  async function getTranslator() {
    if (translatorPromise) {
      return translatorPromise;
    }

    if (!("Translator" in globalThis)) {
      throw new Error("Chrome Translator API is not available in this browser.");
    }

    translatorPromise = Translator.create({
      sourceLanguage: "ja",
      targetLanguage: "vi",
      monitor(monitor) {
        monitor.addEventListener("downloadprogress", (event) => {
          console.log(
            "[JP Reader] Translator model download:",
            `${Math.round(event.loaded * 100)}%`
          );
        });
      }
    });

    try {
      return await translatorPromise;
    } catch (error) {
      translatorPromise = null;
      throw error;
    }
  }

  async function translateJapanese(text) {
    const translator = await getTranslator();
    return translator.translate(text);
  }

  // --------------------------------------------------
  // Selection lifecycle
  // --------------------------------------------------

  function readSelection() {
    const selection = window.getSelection();

    if (!selection || selection.rangeCount === 0) {
      return null;
    }

    const text = selection.toString().trim();

    if (
      !text ||
      text.length > MAX_SELECTION_LENGTH ||
      !containsJapanese(text)
    ) {
      return null;
    }

    const rect = selection.getRangeAt(0).getBoundingClientRect();

    if (!rect || (rect.width === 0 && rect.height === 0)) {
      return null;
    }

    return {
      text,
      rect: {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom
      }
    };
  }

  function setSelection(selectionData) {
    const { text, rect } = selectionData;

    // A genuinely new selection invalidates any old async work and card.
    if (text !== selectedText) {
      activeRequestId++;
    }

    // Selecting different text discards the previous rendered card.
    if (renderedText && text !== renderedText) {
      renderedText = "";
      clearCard();
    }

    selectedText = text;
    selectedRect = rect;

    if (renderedText === text && card.childElementCount > 0) {
      pendingReadingPromise = null;
    } else {
      pendingReadingPromise = analyzeReading(text);
      // Prevent an unhandled rejection if the user never clicks [あ].
      pendingReadingPromise.catch(() => {});
    }

    showActionButton();
  }

  // Selection + dismiss lifecycle.
  // - Select Japanese text -> show [あ].
  // - Click outside without a valid selection -> hide the reader.
  // - Mouse movement / scroll / resize do nothing.
  document.addEventListener("mouseup", (event) => {
    if (root.contains(event.target)) {
      return;
    }

    // Let Chrome finish updating window.getSelection().
    setTimeout(() => {
      const selectionData = readSelection();

      if (selectionData) {
        setSelection(selectionData);
        return;
      }

      hideRoot();
    }, 0);
  });

  // --------------------------------------------------
  // Action button
  // --------------------------------------------------

  actionButton.addEventListener("mousedown", (event) => {
    // Preserve the page selection while clicking [あ].
    event.preventDefault();
    event.stopPropagation();
  });

  actionButton.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();

    if (!selectedText) {
      return;
    }

    const text = selectedText;

    // Same text already rendered: just show the existing card again.
    if (renderedText === text && card.childElementCount > 0) {
      positionCard();
      root.hidden = false;
      actionButton.hidden = true;
      card.hidden = false;
      return;
    }

    const requestId = ++activeRequestId;

    // Start translation directly inside the user click. This matters when
    // Chrome needs user activation to download/create the language pack.
    const translationPromise = translateJapanese(text);

    try {
      const reading = await (
        pendingReadingPromise ?? analyzeReading(text)
      );

      if (requestId !== activeRequestId) {
        return;
      }

      renderReadingOnly(reading);
      renderedText = text;

      try {
        const translation = await translationPromise;

        if (requestId !== activeRequestId) {
          return;
        }

        renderTranslation(translation);
      } catch (error) {
        if (requestId !== activeRequestId) {
          return;
        }

        renderTranslationError(error);
      }
    } catch (error) {
      // Avoid an unhandled rejection from translation if reading failed first.
      translationPromise.catch(() => {});

      if (requestId !== activeRequestId) {
        return;
      }

      renderError(error.message);
    }
  });

  // --------------------------------------------------
  // Rendering
  // --------------------------------------------------

  function renderFurigana(container, tokens) {
    const line = createElement("div", "jp-reader-furigana");

    for (const token of tokens) {
      if (token.reading && containsKanji(token.surface)) {
        const ruby = document.createElement("ruby");
        ruby.appendChild(document.createTextNode(token.surface));

        const rt = document.createElement("rt");
        rt.textContent = token.reading;
        ruby.appendChild(rt);

        line.appendChild(ruby);
      } else {
        line.appendChild(document.createTextNode(token.surface));
      }
    }

    container.appendChild(line);
  }

  function renderReadingOnly(reading) {
    clearCard();
    addThemeToggle(card);

    appendSectionTitle(card, "読み方");
    renderFurigana(card, reading.tokens);

    const translationArea = createElement(
      "div",
      "jp-reader-semantic-area"
    );
    translationArea.id = "jp-reader-translation-area";

    translationArea.appendChild(
      createElement(
        "div",
        "jp-reader-semantic-loading",
        "VI translating..."
      )
    );

    card.appendChild(translationArea);

    positionCard();
    root.hidden = false;
    actionButton.hidden = true;
    card.hidden = false;
  }

  function renderTranslation(translation) {
    const area = card.querySelector("#jp-reader-translation-area");

    if (!area) {
      return;
    }

    area.replaceChildren();
    appendSectionTitle(area, "Meaning");
    area.appendChild(
      createElement("div", "jp-reader-translation", translation)
    );
  }

  function renderTranslationError(error) {
    const area = card.querySelector("#jp-reader-translation-area");

    if (!area) {
      return;
    }

    area.replaceChildren(
      createElement(
        "div",
        "jp-reader-error",
        "Không thể dịch đoạn văn này."
      )
    );

    console.error("[JP Reader] Translator failed:", error);
  }

  function renderError(message) {
    clearCard();
    addThemeToggle(card);
    card.appendChild(createElement("div", "jp-reader-error", message));

    positionCard();
    root.hidden = false;
    actionButton.hidden = true;
    card.hidden = false;
  }

  // --------------------------------------------------
  // Position / visibility
  // --------------------------------------------------

  function showActionButton() {
    if (!selectedRect) {
      return;
    }

    card.hidden = true;
    actionButton.hidden = false;
    root.hidden = false;

    const left = Math.min(
      window.innerWidth - 48,
      Math.max(8, selectedRect.right - 18)
    );

    const top = Math.min(
      window.innerHeight - 48,
      selectedRect.bottom + 8
    );

    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
  }

  function positionCard() {
    if (!selectedRect) {
      return;
    }

    const cardWidth = Math.min(380, window.innerWidth - 16);

    const left = Math.min(
      window.innerWidth - cardWidth - 8,
      Math.max(8, selectedRect.left)
    );

    let top = selectedRect.bottom + 8;

    if (top > window.innerHeight - 160) {
      top = Math.max(8, selectedRect.top - 220);
    }

    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
  }

  function hideRoot() {
    // Invalidate any Kuromoji/Translator result still in flight so it cannot
    // reopen or patch a card after the user has hidden it.
    activeRequestId++;

    root.hidden = true;
    card.hidden = true;
    actionButton.hidden = true;

    selectedText = "";
    selectedRect = null;
    pendingReadingPromise = null;

    // Deliberately keep renderedText + card DOM as a tiny last-result cache.
    // If the same text is selected again, the existing card can be reused.
  }

  // --------------------------------------------------
  // Dismiss
  // --------------------------------------------------

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      hideRoot();
    }
  });

  // Intentionally do NOT hide on scroll, resize, mousemove or mouseleave.
})();
