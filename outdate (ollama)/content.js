(() => {

  const MAX_SELECTION_LENGTH = 500;

  let selectedText = "";
  let selectedRect = null;

  let tokenizerPromise = null;
  let activeRequestId = 0;
  let pendingReadingPromise = null;


  // --------------------------------------------------
  // Root UI
  // --------------------------------------------------

  const root =
    document.createElement("div");

  root.id =
    "jp-reader-root";

  root.hidden = true;
  root.dataset.theme = "light";


  const actionButton =
    document.createElement("button");

  actionButton.id =
    "jp-reader-action";

  actionButton.type =
    "button";

  actionButton.textContent =
    "あ";


  const card =
    document.createElement("div");

  card.id =
    "jp-reader-card";

  card.hidden = true;


  root.append(
    actionButton,
    card
  );


  document.documentElement.appendChild(
    root
  );

  // --------------------------------------------------
  // Theme toggle
  // --------------------------------------------------

 
  function addThemeToggle(container) {
    const button =
      createElement(
        "button",
        "jp-reader-theme-toggle",
        root.dataset.theme === "dark"
          ? "☀"
          : "☾"
      );

    button.type = "button";

    button.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        event.stopPropagation();

        const dark =
          root.dataset.theme === "dark";

        root.dataset.theme =
          dark ? "light" : "dark";

        button.textContent =
          dark ? "☾" : "☀";
      }
    );

    container.appendChild(button);
  }

  // --------------------------------------------------
  // Japanese detection
  // --------------------------------------------------

  function containsJapanese(text) {

    return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u
      .test(text);
  }


  function containsKanji(text) {

    return /\p{Script=Han}/u
      .test(text);
  }


  // --------------------------------------------------
  // Kuromoji
  // --------------------------------------------------

  function getTokenizer() {

    if (tokenizerPromise) {
      return tokenizerPromise;
    }


    tokenizerPromise =
      new Promise((resolve, reject) => {

        if (
          typeof kuromoji === "undefined"
        ) {
          reject(
            new Error(
              "Kuromoji runtime is not loaded"
            )
          );

          return;
        }


        const dicPath =
          chrome.runtime.getURL("dict");


        kuromoji
          .builder({
            dicPath
          })
          .build(
            (error, tokenizer) => {

              if (error) {
                tokenizerPromise = null;
                reject(error);
                return;
              }

              resolve(tokenizer);
            }
          );
      });


    return tokenizerPromise;
  }


  function katakanaToHiragana(text) {

    if (!text) {
      return "";
    }


    return text.replace(
      /[\u30A1-\u30F6]/g,

      (character) => {

        return String.fromCharCode(
          character.charCodeAt(0) -
          0x60
        );
      }
    );
  }

  // --------------------------------------------------
  // Rendering Kuromoji result first
  // --------------------------------------------------
  function renderReadingOnly(
    original,
    reading
  ) {

    clearCard();
    addThemeToggle(card);


    // card.appendChild(
    //   createElement(
    //     "div",
    //     "jp-reader-original",
    //     original
    //   )
    // );


    appendSectionTitle(
      card,
      "読み方"
    );


    renderFurigana(
      card,
      reading.tokens
    );


    // card.appendChild(
    //   createElement(
    //     "div",
    //     "jp-reader-plain-reading",
    //     reading.fullReading
    //   )
    // );


    const semanticArea =
      createElement(
        "div",
        "jp-reader-semantic-area"
      );


    semanticArea.id =
      "jp-reader-semantic-area";


    semanticArea.appendChild(
      createElement(
        "div",
        "jp-reader-semantic-loading",
        "VI translating..."
      )
    );


    card.appendChild(
      semanticArea
    );


    positionCard();

    root.hidden = false;

    actionButton.hidden = true;

    card.hidden = false;
  }


  // --------------------------------------------------
  // Append Ollama semantic rendering
  // --------------------------------------------------
  function appendSemanticResult(
    semantic
  ) {

    const semanticArea =
      document.getElementById(
        "jp-reader-semantic-area"
      );


    if (!semanticArea) {
      return;
    }


    while (
      semanticArea.firstChild
    ) {
      semanticArea.removeChild(
        semanticArea.firstChild
      );
    }


    if (
      semantic.translation_vi
    ) {

      appendSectionTitle(
        semanticArea,
        "Meaning"
      );


      semanticArea.appendChild(
        createElement(
          "div",
          "jp-reader-translation",
          semantic.translation_vi
        )
      );
    }


    if (
      Array.isArray(
        semantic.words
      ) &&
      semantic.words.length > 0
    ) {

      appendSectionTitle(
        semanticArea,
        "Vocabulary"
      );


      const wordList =
        createElement(
          "div",
          "jp-reader-word-list"
        );


      for (
        const word of
        semantic.words
      ) {

        const row =
          createElement(
            "div",
            "jp-reader-word"
          );


        row.append(
          createElement(
            "span",
            "jp-reader-word-surface",
            word.surface
          ),

          createElement(
            "span",
            "jp-reader-word-meaning",
            word.meaning_vi
          )
        );


        wordList.appendChild(row);
      }


      semanticArea.appendChild(
        wordList
      );
    }


    if (
      semantic.usage_vi
    ) {

      appendSectionTitle(
        semanticArea,
        "Usage"
      );


      semanticArea.appendChild(
        createElement(
          "div",
          "jp-reader-description",
          semantic.usage_vi
        )
      );
    }


    if (
      semantic.grammar_note_vi
    ) {

      appendSectionTitle(
        semanticArea,
        "Grammar"
      );


      semanticArea.appendChild(
        createElement(
          "div",
          "jp-reader-description",
          semantic.grammar_note_vi
        )
      );
    }
  }

  // --------------------------------------------------
  // Analyze reading
  // --------------------------------------------------
  async function analyzeReading(text) {

    const tokenizer =
      await getTokenizer();


    const rawTokens =
      tokenizer.tokenize(text);


    const tokens =
      rawTokens.map((token) => {

        let reading = "";

        if (
          token.reading &&
          token.reading !== "*"
        ) {
          reading =
            katakanaToHiragana(
              token.reading
            );
        }


        return {
          surface:
            token.surface_form,

          reading,

          basicForm:
            token.basic_form &&
              token.basic_form !== "*"
              ? token.basic_form
              : "",

          pos:
            token.pos || "",

          wordType:
            token.word_type || ""
        };
      });


    const readingHints = [];

    const seen =
      new Set();


    for (const token of tokens) {

      if (
        !token.reading ||
        !containsKanji(token.surface)
      ) {
        continue;
      }


      const key =
        `${token.surface}:${token.reading}`;


      if (seen.has(key)) {
        continue;
      }


      seen.add(key);


      readingHints.push({
        surface: token.surface,
        reading: token.reading
      });
    }


    const fullReading =
      tokens
        .map((token) => {
          return (
            token.reading ||
            token.surface
          );
        })
        .join("");


    return {
      tokens,
      readingHints,
      fullReading
    };
  }


  // --------------------------------------------------
  // Selection
  // --------------------------------------------------

  document.addEventListener(
    "mouseup",

    (event) => {

      if (root.contains(event.target)) {
        return;
      }


      // Let Chrome finish updating Selection first.
      setTimeout(() => {

        const selection =
          window.getSelection();


        if (
          !selection ||
          selection.rangeCount === 0
        ) {
          hideRoot();
          return;
        }


        const text =
          selection
            .toString()
            .trim();


        if (
          !text ||
          text.length >
          MAX_SELECTION_LENGTH ||
          !containsJapanese(text)
        ) {
          hideRoot();
          return;
        }


        const range =
          selection.getRangeAt(0);


        const rect =
          range.getBoundingClientRect();


        if (
          !rect ||
          (
            rect.width === 0 &&
            rect.height === 0
          )
        ) {
          hideRoot();
          return;
        }


        selectedText = text;

        selectedRect = {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom
        };
        pendingReadingPromise = analyzeReading(text);


        showActionButton();


        // Start loading Kuromoji immediately.
        // Usually ready before user clicks [あ].
        getTokenizer()
          .catch((error) => {
            console.warn(
              "[JP Reader] Kuromoji preload failed:",
              error
            );
          });

      }, 0);
    }
  );


  // --------------------------------------------------
  // Translate action
  // --------------------------------------------------

  actionButton.addEventListener(
    "mousedown",

    (event) => {

      event.preventDefault();
      event.stopPropagation();
    }
  );


  actionButton.addEventListener(
    "click",

    async (event) => {

      event.preventDefault();
      event.stopPropagation();


      if (!selectedText) {
        return;
      }


      const requestId =
        ++activeRequestId;


      const text =
        selectedText;


      showLoadingCard();


      try {

        // Deterministic reading first.
        const reading =
          await (
            pendingReadingPromise ??
            analyzeReading(text)
          );


        if (
          requestId !== activeRequestId
        ) {
          return;
        }

        // Outdate: return both Kuromoji and Ollama results together.
        // const semantic =
        //   sendAnalyzeMessage(
        //     text,
        //     reading.readingHints
        //   );

        // New: Start Ollama immediately.
        const semanticPromise =
          sendAnalyzeMessage(
            text,
            reading.readingHints
          );

        // New: Do NOT wait for Ollama.
        // Show Kuromoji result now.
        renderReadingOnly(
          text,
          reading
        );


        // Wait in background.
        const semantic =
          await semanticPromise;

        if (
          requestId !== activeRequestId
        ) {
          return;
        }

        // Outdate: render both Kuromoji and Ollama results together.
        // renderResult(
        //   text,
        //   reading,
        //   semantic
        // );


        // New: Append semantic information
        // to the existing card.
        appendSemanticResult(
          semantic
        );

      } catch (error) {

        if (
          requestId !== activeRequestId
        ) {
          return;
        }


        renderError(
          error.message
        );
      }
    }
  );


  // --------------------------------------------------
  // Background communication
  // --------------------------------------------------

  function sendAnalyzeMessage(
    text,
    readingHints
  ) {

    return new Promise(
      (resolve, reject) => {

        chrome.runtime.sendMessage(
          {
            type:
              "ANALYZE_JAPANESE",

            text,

            readingHints
          },

          (response) => {

            if (
              chrome.runtime.lastError
            ) {
              reject(
                new Error(
                  chrome.runtime
                    .lastError
                    .message
                )
              );

              return;
            }


            if (
              !response ||
              response.ok !== true
            ) {
              reject(
                new Error(
                  response?.error ||
                  "Unknown extension error"
                )
              );

              return;
            }


            resolve(
              response.data
            );
          }
        );
      }
    );
  }


  // --------------------------------------------------
  // Rendering
  // --------------------------------------------------

  function clearCard() {

    while (
      card.firstChild
    ) {
      card.removeChild(
        card.firstChild
      );
    }
  }


  function createElement(
    tag,
    className,
    text
  ) {

    const element =
      document.createElement(tag);


    if (className) {
      element.className =
        className;
    }


    if (
      text !== undefined &&
      text !== null
    ) {
      element.textContent =
        String(text);
    }


    return element;
  }


  function appendSectionTitle(
    container,
    text
  ) {

    container.appendChild(
      createElement(
        "div",
        "jp-reader-section-title",
        text
      )
    );
  }


  function renderFurigana(
    container,
    tokens
  ) {

    const line =
      createElement(
        "div",
        "jp-reader-furigana"
      );


    for (
      const token of tokens
    ) {

      if (
        token.reading &&
        containsKanji(token.surface)
      ) {

        const ruby =
          document.createElement(
            "ruby"
          );


        ruby.appendChild(
          document.createTextNode(
            token.surface
          )
        );


        const rt =
          document.createElement(
            "rt"
          );

        rt.textContent =
          token.reading;


        ruby.appendChild(rt);

        line.appendChild(ruby);

      } else {

        line.appendChild(
          document.createTextNode(
            token.surface
          )
        );
      }
    }


    container.appendChild(line);
  }

  // Outdate: render both Kuromoji and Ollama results together.
  function renderResult(
    original,
    reading,
    semantic
  ) {

    clearCard();


    const header =
      createElement(
        "div",
        "jp-reader-original",
        original
      );

    card.appendChild(header);


    appendSectionTitle(
      card,
      "読み方"
    );


    renderFurigana(
      card,
      reading.tokens
    );


    const plainReading =
      createElement(
        "div",
        "jp-reader-plain-reading",
        reading.fullReading
      );

    card.appendChild(
      plainReading
    );


    if (
      semantic.translation_vi
    ) {

      appendSectionTitle(
        card,
        "Nghĩa"
      );


      card.appendChild(
        createElement(
          "div",
          "jp-reader-translation",
          semantic.translation_vi
        )
      );
    }


    if (
      Array.isArray(
        semantic.words
      ) &&
      semantic.words.length > 0
    ) {

      appendSectionTitle(
        card,
        "Từ vựng"
      );


      const wordList =
        createElement(
          "div",
          "jp-reader-word-list"
        );


      for (
        const word of
        semantic.words
      ) {

        const row =
          createElement(
            "div",
            "jp-reader-word"
          );


        const surface =
          createElement(
            "span",
            "jp-reader-word-surface",
            word.surface
          );


        const meaning =
          createElement(
            "span",
            "jp-reader-word-meaning",
            word.meaning_vi
          );


        row.append(
          surface,
          meaning
        );


        wordList.appendChild(
          row
        );
      }


      card.appendChild(
        wordList
      );
    }


    if (
      semantic.usage_vi
    ) {

      appendSectionTitle(
        card,
        "Cách dùng"
      );


      card.appendChild(
        createElement(
          "div",
          "jp-reader-description",
          semantic.usage_vi
        )
      );
    }


    if (
      semantic.grammar_note_vi
    ) {

      appendSectionTitle(
        card,
        "Ngữ pháp"
      );


      card.appendChild(
        createElement(
          "div",
          "jp-reader-description",
          semantic.grammar_note_vi
        )
      );
    }


    positionCard();

    root.hidden = false;
    actionButton.hidden = true;
    card.hidden = false;
  }


  function renderError(message) {

    clearCard();


    card.appendChild(
      createElement(
        "div",
        "jp-reader-error",
        message
      )
    );


    positionCard();

    root.hidden = false;
    actionButton.hidden = true;
    card.hidden = false;
  }


  function showLoadingCard() {

    clearCard();


    card.appendChild(
      createElement(
        "div",
        "jp-reader-loading",
        "Analyzing..."
      )
    );


    positionCard();

    root.hidden = false;
    actionButton.hidden = true;
    card.hidden = false;
  }


  function showActionButton() {

    card.hidden = true;

    actionButton.hidden =
      false;

    root.hidden = false;


    const left =
      Math.min(
        window.innerWidth - 48,
        Math.max(
          8,
          selectedRect.right - 18
        )
      );


    const top =
      Math.min(
        window.innerHeight - 48,
        selectedRect.bottom + 8
      );


    root.style.left =
      `${left}px`;

    root.style.top =
      `${top}px`;
  }


  function positionCard() {

    if (!selectedRect) {
      return;
    }


    const CARD_WIDTH =
      Math.min(
        380,
        window.innerWidth - 16
      );


    const left =
      Math.min(
        window.innerWidth -
        CARD_WIDTH -
        8,

        Math.max(
          8,
          selectedRect.left
        )
      );


    let top =
      selectedRect.bottom + 8;


    // If card would start too low,
    // display it above the selection.
    if (
      top >
      window.innerHeight - 160
    ) {

      top =
        Math.max(
          8,
          selectedRect.top - 220
        );
    }


    root.style.left =
      `${left}px`;

    root.style.top =
      `${top}px`;
  }


  function hideRoot() {

    ++activeRequestId;

    root.hidden = true;

    card.hidden = true;

    actionButton.hidden = true;

    selectedText = "";
    selectedRect = null;
  }


  // --------------------------------------------------
  // Dismiss
  // --------------------------------------------------

  document.addEventListener(
    "keydown",

    (event) => {

      if (
        event.key === "Escape"
      ) {
        hideRoot();
      }
    }
  );


  window.addEventListener(
    "scroll",
    hideRoot,
    {
      passive: true
    }
  );


  window.addEventListener(
    "resize",
    hideRoot
  );

})();