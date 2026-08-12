const OLLAMA_URL = "http://127.0.0.1:11434/api/generate";

const MODEL = "jp-reader-qwen3.5:latest ";

const MAX_TEXT_LENGTH = 500;
const MAX_HINTS = 30;


const SEMANTIC_SCHEMA = {
  type: "object",

  properties: {
    words: {
      type: "array",
      maxItems: 12,

      items: {
        type: "object",

        properties: {
          surface: {
            type: "string"
          },

          meaning_vi: {
            type: "string"
          }
        },

        required: [
          "surface",
          "meaning_vi"
        ],

        additionalProperties: false
      }
    },

    translation_vi: {
      type: "string"
    },

    usage_vi: {
      type: "string"
    },

    grammar_note_vi: {
      type: "string"
    }
  },

  required: [
    "words",
    "translation_vi",
    "usage_vi",
    "grammar_note_vi"
  ],

  additionalProperties: false
};


// --------------------------------------------------
// Model warm-up
// --------------------------------------------------

async function warmModel() {
  try {
    await fetch(OLLAMA_URL, {
      method: "POST",

      headers: {
        "Content-Type": "application/json"
      },

      body: JSON.stringify({
        model: MODEL,
        stream: false,
        keep_alive: -1
      })
    });

    console.log("[JP Reader] Ollama model is warm.");

  } catch (error) {
    console.warn(
      "[JP Reader] Could not warm Ollama:",
      error.message
    );
  }
}


chrome.runtime.onInstalled.addListener(() => {
  warmModel();
});


chrome.runtime.onStartup.addListener(() => {
  warmModel();
});


// Also try whenever this service worker starts.
warmModel();


// --------------------------------------------------
// Message handling
// --------------------------------------------------

chrome.runtime.onMessage.addListener(
  (message, sender, sendResponse) => {

    // Only accept messages from this extension.
    if (sender.id !== chrome.runtime.id) {
      sendResponse({
        ok: false,
        error: "Invalid sender"
      });

      return;
    }


    if (
      !message ||
      message.type !== "ANALYZE_JAPANESE"
    ) {
      return;
    }


    analyzeRequest(message)
      .then((data) => {
        sendResponse({
          ok: true,
          data
        });
      })

      .catch((error) => {
        console.error(error);

        sendResponse({
          ok: false,
          error: error.message
        });
      });


    // Keep message channel open for async response.
    return true;
  }
);


// --------------------------------------------------
// Validation
// --------------------------------------------------

function validateText(value) {

  if (typeof value !== "string") {
    throw new Error("Invalid text");
  }

  const text = value.trim();

  if (!text) {
    throw new Error("Empty text");
  }

  if (text.length > MAX_TEXT_LENGTH) {
    throw new Error(
      `Text is too long. Maximum ${MAX_TEXT_LENGTH} characters.`
    );
  }

  return text;
}


function validateHints(value) {

  if (!Array.isArray(value)) {
    return [];
  }

  const output = [];

  for (
    const item of value.slice(0, MAX_HINTS)
  ) {

    if (
      !item ||
      typeof item.surface !== "string" ||
      typeof item.reading !== "string"
    ) {
      continue;
    }

    const surface =
      item.surface.trim().slice(0, 50);

    const reading =
      item.reading.trim().slice(0, 100);


    if (!surface || !reading) {
      continue;
    }

    output.push({
      surface,
      reading
    });
  }

  return output;
}


function validateSemanticOutput(value) {

  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new Error(
      "Invalid model output"
    );
  }


  if (
    !Array.isArray(value.words) ||
    typeof value.translation_vi !== "string" ||
    typeof value.usage_vi !== "string" ||
    typeof value.grammar_note_vi !== "string"
  ) {
    throw new Error(
      "Model output does not match schema"
    );
  }


  const words = value.words
    .slice(0, 12)
    .filter((word) => {
      return (
        word &&
        typeof word.surface === "string" &&
        typeof word.meaning_vi === "string"
      );
    })
    .map((word) => ({
      surface: word.surface.slice(0, 100),
      meaning_vi: word.meaning_vi.slice(0, 500)
    }));


  return {
    words,

    translation_vi:
      value.translation_vi.slice(0, 1500),

    usage_vi:
      value.usage_vi.slice(0, 2500),

    grammar_note_vi:
      value.grammar_note_vi.slice(0, 1500)
  };
}


// --------------------------------------------------
// Ollama
// --------------------------------------------------

async function analyzeRequest(message) {

  const text =
    validateText(message.text);

  const readingHints =
    validateHints(message.readingHints);


  const payload = {
    text,
    authoritative_readings:
      readingHints
  };

  const prompt =
    JSON.stringify(payload);


  let response;

  try {
    response = await fetch(
      OLLAMA_URL,
      {
        method: "POST",

        headers: {
          "Content-Type":
            "application/json"
        },

        body: JSON.stringify({
          model: MODEL,

          prompt,

          stream: false,

          think: false,

          keep_alive: -1,

          format: SEMANTIC_SCHEMA,

          options: {
            temperature: 0,
            num_predict: 400
          }
        })
      }
    );

  } catch {
    throw new Error(
      "Cannot connect to Ollama at 127.0.0.1:11434"
    );
  }


  if (!response.ok) {

    const body =
      await response.text();

    throw new Error(
      `Ollama error ${response.status}: ${body.slice(0, 300)}`
    );
  }


  const raw =
    await response.json();


  if (
    typeof raw.response !== "string"
  ) {
    throw new Error(
      "Ollama returned an invalid response"
    );
  }


  let parsed;

  try {
    parsed =
      JSON.parse(raw.response);

  } catch {
    throw new Error(
      "Model did not return valid JSON"
    );
  }


  return validateSemanticOutput(parsed);
}