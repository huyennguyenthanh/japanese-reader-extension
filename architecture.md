# Project overview

An Chrome extension that allows users to select Japanese text on a webpage and generate a tooltip with the reading and meaning of the selected text. The extension uses Ollama to generate the tooltip content.


## Folder structure

```
jp-reader/
│
├── manifest.json           # Chrome extension manifest
├── content.js              # content script    
├── background.js           # background script with preload logic
└── style.css               # tooltip styling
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
    └── ...
```

## Architecture

```
Japanese webpage
      │
      │ select text
      ▼
content.js
      │
      ├── Kuromoji local
      │      └── deterministic reading / furigana
      │
      └── [あ] click
              │
              ▼
        background.js
              │
              │ validated message
              ▼
       127.0.0.1:11434
              │
              ▼
     jp-reader-semantic
              │
              │ JSON Schema
              ▼
         semantic JSON
              │
              ▼
content.js merges:
Kuromoji + Ollama
              │
              ▼
         Tooltip
```


## Lifecycle of Ollama 

```
Mac starts
   ↓
Ollama starts

Chrome extension background starts
   ↓
preload jp-reader
keep_alive = -1
   ↓
┌─────────────────────────┐
│ jp-reader resident RAM  │
└─────────────────────────┘

User selects text
   ↓
[あ]
   ↓
generate
   ↓
JSON
   ↓
tooltip

repeat...
   ↓
no model cold start
```

## Implementation details

### Phase 1: Test Ollama

1. Verify Ollama environment
2. Pull base model qwen3.5
3. Smoke-test base model
4. Create Modelfile for jp-reader
5. Add system prompt
6. Add one-shot example
7. ollama create jp-reader
8. Test with API + JSON Schema
9. Create 15–20 test cases
10. Evaluate furigana / translation / usage / latency
11. If needed: adjust prompt → two-shot → change quantization/model
12. Freeze jp-reader V1

