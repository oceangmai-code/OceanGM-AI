import { VERSION } from "./config.mjs";

export function openApiSpec({ baseUrl = "http://localhost:3000" } = {}) {
  const modelRef = { $ref: "#/components/schemas/Model" };
  const spec = {
    openapi: "3.1.0",
    info: {
      title: "OCEAN AI",
      version: VERSION,
      description:
        "Your own Gemini 4-class model endpoint: OpenAI-compatible chat completions with streaming, tool calls, vision, structured output, media generation and native Gemini reasoning controls. Every /v1 route also answers under /v2, and /v1 stays supported as a compatibility alias. Built and owned by a.p (Ash).",
      contact: { name: "a.p (Ash)", url: "https://oceangm.shop", email: "OceanGMAI@oceangm.shop" },
    },
    servers: [{ url: baseUrl }],
    security: [{ bearerAuth: [] }],
    tags: [
      { name: "Models" },
      { name: "Chat" },
      { name: "Files" },
      { name: "Embeddings" },
      { name: "Generate" },
      { name: "Music" },
      { name: "Web" },
      { name: "Agent" },
      { name: "Account" },
      { name: "Rewards" },
      { name: "Chats" },
      { name: "Mail" },
      { name: "Billing" },
      { name: "Admin" },
    ],
    paths: {
      "/v1/models": {
        get: {
          tags: ["Models"],
          summary: "List models",
          operationId: "listModels",
          responses: {
            200: {
              description: "Every OCEAN alias plus the upstream catalog.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      object: { type: "string", const: "list" },
                      data: { type: "array", items: modelRef },
                    },
                  },
                },
              },
            },
            401: { $ref: "#/components/responses/Unauthorized" },
          },
        },
      },
      "/v1/chat/completions": {
        post: {
          tags: ["Chat"],
          summary: "Create a chat completion",
          description:
            "OpenAI-compatible. Send stream: true for SSE chunks. Tools, vision, JSON schema, reasoning_effort and intellect are supported. intellect=auto spends more inference on hard requests; deep and max run a multi-pass deliberation before answering. Set temperature: 0 to enable exact-match caching.",
          operationId: "chatCompletions",
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/ChatRequest" } },
            },
          },
          responses: {
            200: {
              description: "A completion, or an SSE stream when stream is true.",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ChatResponse" } },
                "text/event-stream": {
                  schema: { type: "string" },
                  example:
                    'data: {"id":"chatcmpl-...","object":"chat.completion.chunk","choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n',
                },
              },
            },
            400: { $ref: "#/components/responses/BadRequest" },
            401: { $ref: "#/components/responses/Unauthorized" },
            429: { $ref: "#/components/responses/RateLimited" },
          },
        },
      },
      "/v1/embeddings": {
        post: {
          tags: ["Embeddings"],
          summary: "Create embeddings",
          description: "Needs a Gemini API key. The local relay does not expose embeddings.",
          operationId: "embeddings",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["input"],
                  properties: {
                    model: { type: "string", default: "ocean-embed" },
                    input: {
                      oneOf: [
                        { type: "string" },
                        { type: "array", items: { type: "string" }, maxItems: 100 },
                      ],
                    },
                  },
                },
              },
            },
          },
          responses: {
            200: {
              description: "Embedding vectors.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      object: { type: "string" },
                      data: { type: "array", items: { type: "object" } },
                      model: { type: "string" },
                      usage: { $ref: "#/components/schemas/Usage" },
                    },
                  },
                },
              },
            },
            501: { description: "No embedding provider is configured." },
          },
        },
      },
      "/v1/generate": {
        post: {
          tags: ["Chat"],
          summary: "One-shot generation",
          description: "A smaller native endpoint: send a prompt, get text. No OpenAI envelope.",
          operationId: "generate",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    prompt: { type: "string" },
                    system: { type: "string" },
                    model: { type: "string", default: "ocean" },
                    images: { type: "array", items: { type: "string", format: "uri" } },
                    json_schema: { type: "object", additionalProperties: true },
                    temperature: { type: "number", minimum: 0, maximum: 2 },
                    max_tokens: { type: "integer", minimum: 1 },
                    reasoning_effort: { $ref: "#/components/schemas/ReasoningEffort" },
                    intellect: {
                      type: "string",
                      enum: ["auto", "instant", "standard", "deep", "max"],
                      default: "auto",
                    },
                  },
                  required: ["prompt"],
                },
              },
            },
          },
          responses: {
            200: {
              description: "The generated text.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      object: { type: "string", const: "ocean.generation" },
                      model: { type: "string" },
                      text: { type: "string" },
                      usage: { $ref: "#/components/schemas/Usage" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/v1/files": {
        post: {
          tags: ["Files"],
          summary: "Upload a file",
          description:
            "Send multipart/form-data with a field named file, or a raw body with x-filename. Up to 150 MB, with audio and video clips limited to 10 minutes. Photos, PDFs, audio, video, text files and Word, PowerPoint or Excel documents are accepted. Audio and video responses include duration_seconds. The returned id goes in a message as {\"type\":\"file\",\"file\":{\"file_id\":\"...\"}}.",
          operationId: "uploadFile",
          requestBody: {
            required: true,
            content: {
              "multipart/form-data": {
                schema: {
                  type: "object",
                  properties: {
                    file: { type: "string", format: "binary" },
                    purpose: { type: "string", default: "assistant" },
                  },
                  required: ["file"],
                },
              },
              "application/octet-stream": { schema: { type: "string", format: "binary" } },
            },
          },
          responses: {
            201: {
              description: "The stored file.",
              content: { "application/json": { schema: { $ref: "#/components/schemas/File" } } },
            },
            400: { $ref: "#/components/responses/BadRequest" },
            401: { $ref: "#/components/responses/Unauthorized" },
            413: { description: "The file is larger than 150 MB, or an audio or video clip is longer than 10 minutes." },
            415: { description: "Ocean cannot read that file type." },
          },
        },
        get: {
          tags: ["Files"],
          summary: "List files",
          description: "Files uploaded by this key, newest first. Admin keys see every file.",
          operationId: "listFiles",
          responses: {
            200: {
              description: "A list of file objects.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      object: { type: "string", const: "list" },
                      data: { type: "array", items: { $ref: "#/components/schemas/File" } },
                      has_more: { type: "boolean" },
                    },
                  },
                },
              },
            },
            401: { $ref: "#/components/responses/Unauthorized" },
          },
        },
      },
      "/v1/files/{id}": {
        get: {
          tags: ["Files"],
          summary: "One file's metadata",
          operationId: "getFile",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            200: { description: "The file object.", content: { "application/json": { schema: { $ref: "#/components/schemas/File" } } } },
            404: { description: "No such file, or it belongs to another key." },
          },
        },
        delete: {
          tags: ["Files"],
          summary: "Delete a file",
          operationId: "deleteFile",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Deleted." }, 404: { description: "No such file." } },
        },
      },
      "/v1/files/{id}/content": {
        get: {
          tags: ["Files"],
          summary: "The file's bytes",
          operationId: "fileContent",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            200: { description: "The raw file.", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } },
            404: { description: "No such file." },
          },
        },
      },
      "/v1/me": {
        get: {
          tags: ["Account"],
          summary: "The current key, its limits and today's usage",
          operationId: "me",
          responses: { 200: { description: "Key metadata." }, 401: { $ref: "#/components/responses/Unauthorized" } },
        },
      },
      "/v1/usage": {
        get: {
          tags: ["Account"],
          summary: "Usage for this key",
          operationId: "usage",
          parameters: [
            { name: "days", in: "query", schema: { type: "integer", minimum: 1, maximum: 90, default: 14 } },
          ],
          responses: { 200: { description: "Daily usage series." } },
        },
      },
      "/v1/requests": {
        get: {
          tags: ["Account"],
          summary: "Recent request metadata for this key",
          description: "Your own calls only. Prompt text appears only when the admin turns on prompt logging.",
          operationId: "requests",
          parameters: [
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 200, default: 50 } },
          ],
          responses: { 200: { description: "Newest first." }, 401: { $ref: "#/components/responses/Unauthorized" } },
        },
      },
      "/admin/sessions": {
        get: {
          tags: ["Admin"],
          summary: "Access links",
          operationId: "listSessions",
          responses: { 200: { description: "Every link, with its key and status." }, 403: { $ref: "#/components/responses/Forbidden" } },
        },
        post: {
          tags: ["Admin"],
          summary: "Create an access link",
          description: "Returns a URL that opens the console signed in as the link's key. Optional keyId issues the link for another key. Optional days is 1 to 365 (default 30).",
          operationId: "createSession",
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string", maxLength: 60 },
                    keyId: { type: "string" },
                    days: { type: "integer", minimum: 1, maximum: 365, default: 30 },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "The link and its token." }, 403: { $ref: "#/components/responses/Forbidden" } },
        },
      },
      "/admin/sessions/{id}": {
        delete: {
          tags: ["Admin"],
          summary: "Revoke an access link",
          operationId: "revokeSession",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Revoked." }, 404: { description: "No such link." } },
        },
      },
      "/admin/overview": {
        get: {
          tags: ["Admin"],
          summary: "Everything the console needs",
          operationId: "adminOverview",
          responses: {
            200: { description: "Providers, usage, keys and recent requests." },
            403: { $ref: "#/components/responses/Forbidden" },
          },
        },
      },
      "/v1/images/generations": {
        post: {
          tags: ["Generate"],
          summary: "Generate or edit an image",
          operationId: "generateImage",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["prompt"],
                  properties: {
                    prompt: { type: "string" },
                    model: { type: "string", default: "ocean-image", enum: ["ocean-image", "ocean-image-fast"] },
                    size: { type: "string", description: "1024x1024, 1536x1024, 1024x1536, an aspect like 16:9, or 8k for a 7680-pixel WebP export." },
                    n: { type: "integer", minimum: 1, maximum: 4 },
                    image: { type: "string", description: "A file id, a data URI or an https URL to edit." },
                    response_format: { type: "string", enum: ["url", "b64_json"], default: "url" },
                  },
                },
              },
            },
          },
          responses: {
            200: {
              description: "Generated images, each with a file id and a signed URL.",
              content: { "application/json": { schema: { type: "object", properties: { created: { type: "integer" }, model: { type: "string" }, data: { type: "array", items: { type: "object" } } } } } },
            },
            400: { $ref: "#/components/responses/BadRequest" },
            429: { description: "The provider's media quota is exhausted. The error carries retry_after." },
          },
        },
      },
      "/v1/audio/speech": {
        post: {
          tags: ["Generate"],
          summary: "Text to speech with neural voices and prosody controls",
          operationId: "generateSpeech",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["input"],
                  properties: {
                    input: { type: "string", maxLength: 4000 },
                    model: { type: "string", default: "ocean-voice" },
                    voice: { type: "string", default: "Kore", description: "One of the 30 neural voices from GET /v1/voices." },
                    preset: { type: "string", enum: ["friday", "jarvis", "natural", "nova", "whisper", "narrator", "newsroom"] },
                    emotion: { type: "string", description: "warm, calm, confident, cheerful, playful, sultry, empathetic, serious, excited or deadpan." },
                    accent: { type: "string", description: "neutral, irish, british, london, american, australian, scottish, indian or french." },
                    pace: { type: "number", minimum: 0.75, maximum: 1.35, default: 1 },
                    pitch: { type: "number", minimum: -6, maximum: 6, default: 0, description: "Semitones, as a direction to the model." },
                    warmth: { type: "number", minimum: -100, maximum: 100, default: 20 },
                    presence: { type: "number", minimum: -100, maximum: 100, default: 15 },
                    breathiness: { type: "number", minimum: 0, maximum: 100, default: 25 },
                    energy: { type: "number", minimum: 0, maximum: 100, default: 55 },
                    articulation: { type: "number", minimum: 0, maximum: 100, default: 60 },
                    pauses: { type: "string", enum: ["tight", "natural", "dramatic"], default: "natural" },
                    style: { type: "string", description: "Free-text character direction, appended to the compiled prosody." },
                    instructions: { type: "string", description: "Alias for style (kept for compatibility)." },
                    humanize: { type: "boolean", default: true, description: "Apply the WAV humanizer (high-pass, warmth, presence, compression, normalise, fades)." },
                    engine: { type: "string", enum: ["auto", "ocean", "openai", "elevenlabs"], default: "auto" },
                    format: { type: "string", enum: ["wav", "json"], default: "wav" },
                  },
                },
              },
            },
          },
          responses: {
            200: {
              description: "Audio bytes, or JSON with a signed URL when format is json. Headers carry x-ocean-voice, x-ocean-engine, x-ocean-preset and x-ocean-humanized.",
              content: { "audio/wav": { schema: { type: "string", format: "binary" } }, "application/json": { schema: { type: "object" } } },
            },
            400: { $ref: "#/components/responses/BadRequest" },
            503: { description: "No speech provider is configured for the requested engine." },
          },
        },
      },
      "/v1/voices": {
        get: {
          tags: ["Generate"],
          summary: "Voice catalog, presets, controls and available engines",
          operationId: "listVoices",
          responses: {
            200: {
              description: "30 neural voice profiles with character notes, seven presets, slider controls, emotions, accents and engine availability.",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
      "/v1/audio/transcriptions": {
        post: {
          tags: ["Generate"],
          summary: "Crisp speech-to-text transcription",
          operationId: "transcribeAudio",
          requestBody: {
            required: true,
            content: {
              "multipart/form-data": {
                schema: {
                  type: "object",
                  properties: {
                    file: { type: "string", format: "binary", description: "Audio clip up to 10 minutes / 150 MB." },
                    language: { type: "string", description: "Optional language hint." },
                    prompt: { type: "string", description: "Optional context hint (names, jargon)." },
                  },
                },
              },
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    file_id: { type: "string", description: "An uploaded audio file id from /v1/files." },
                    audio: { type: "string", description: "Base64 audio bytes or a data URI." },
                    mime_type: { type: "string" },
                    language: { type: "string" },
                    prompt: { type: "string" },
                  },
                },
              },
            },
          },
          responses: {
            200: {
              description: "The verbatim, punctuated transcript with duration and model metadata.",
              content: { "application/json": { schema: { type: "object", properties: { object: { type: "string" }, text: { type: "string" }, model: { type: "string" }, duration_seconds: { type: "number" } } } } },
            },
            400: { $ref: "#/components/responses/BadRequest" },
            413: { description: "Audio over 10 minutes or 150 MB." },
          },
        },
      },
      "/v1/audio/music": {
        post: {
          tags: ["Generate"],
          summary: "Generate music",
          operationId: "generateMusic",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object", required: ["prompt"], properties: { prompt: { type: "string" }, model: { type: "string", default: "ocean-music" } } } } },
          },
          responses: { 201: { description: "A generated track with a signed URL." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/v1/music/theory": {
        post: {
          tags: ["Music"],
          summary: "Spell a scale and its diatonic chords",
          operationId: "musicTheory",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["key", "mode"],
                  properties: {
                    key: { type: "string", example: "E" },
                    mode: { type: "string", example: "minor" },
                    seventh: { type: "boolean", default: false },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "The spelled scale, its seven chords and their function." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/v1/music/compose": {
        post: {
          tags: ["Music"],
          summary: "Compose a track and render audio and MIDI",
          operationId: "composeMusic",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["prompt"],
                  properties: {
                    prompt: { type: "string", description: "A description of the track. Mood, genre and key words are read." },
                    key: { type: "string", example: "E" },
                    mode: { type: "string", example: "minor" },
                    genre: { type: "string", example: "lofi" },
                    bpm: { type: "integer", minimum: 40, maximum: 220 },
                    bars: { type: "integer", minimum: 4, maximum: 600 },
                    seconds: { type: "integer", minimum: 8, maximum: 600, description: "Track length. Up to 600 seconds (ten minutes); the arrangement grows automatically to cover it." },
                    progression: { type: "string", description: "A progression id such as pop, jazz, lofi or cinematic." },
                    seed: { type: "string", description: "Change this to get a different melody and groove from the same settings." },
                  },
                },
              },
            },
          },
          responses: {
            201: { description: "The composition, a rendered WAV and a Standard MIDI File." },
            400: { $ref: "#/components/responses/BadRequest" },
          },
        },
      },
      "/v1/music/ask": {
        post: {
          tags: ["Music"],
          summary: "Ask the music director",
          operationId: "askMusicDirector",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object", required: ["question"], properties: { question: { type: "string" }, file_id: { type: "string", description: "Optional uploaded audio, video or document for the music director to analyse." }, history: { type: "array", items: { type: "object" } }, model: { type: "string", default: "ocean" } } } } },
          },
          responses: { 200: { description: "A theory, arrangement or production answer." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/v1/music/status": {
        get: {
          tags: ["Music"],
          summary: "Which music engines are available and why",
          description: "Reports whether hosted Gemini Lyria is usable on this deployment and, if not, the exact reason recorded on the last attempt. Ocean's offline composer is always available for full WAV and MIDI tracks up to ten minutes.",
          operationId: "musicStatus",
          responses: { 200: { description: "Active engine, hosted Lyria readiness and the fallback reason." } },
        },
      },
      "/v1/web/search": {
        post: {
          tags: ["Web"],
          summary: "Search the live web",
          operationId: "webSearch",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object", required: ["query"], properties: { query: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 20, default: 8 }, provider: { type: "string", enum: ["brave", "tavily", "serper", "duckduckgo", "bing", "wikipedia"], description: "Optional preference. Keyed providers need their env key (BRAVE_SEARCH_API_KEY, TAVILY_API_KEY or SERPER_API_KEY); keyless sources race DuckDuckGo and Bing and fall back to Google News and Wikipedia." } } } } },
          },
          responses: { 200: { description: "Ranked results with titles, URLs and snippets." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/v1/web/fetch": {
        post: {
          tags: ["Web"],
          summary: "Read a public web page",
          operationId: "webFetch",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object", required: ["url"], properties: { url: { type: "string" }, max_chars: { type: "integer", minimum: 500, maximum: 40000, default: 14000 } } } } },
          },
          responses: { 200: { description: "The page title, plain text and links. Private addresses are refused." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/v1/web/links": {
        post: {
          tags: ["Web"],
          summary: "Pull up links from the web",
          description: "Send a query to get clickable search-result links, or a url to get the links on that page. Set deep: true to also read the top two results and include their links.",
          operationId: "webLinks",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object", properties: { query: { type: "string", example: "official Python tutorial" }, url: { type: "string", example: "https://example.org" }, limit: { type: "integer", minimum: 1, maximum: 20, default: 8 }, deep: { type: "boolean", default: false } } } } },
          },
          responses: { 200: { description: "A list of links with titles and URLs." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/v1/device/capabilities": {
        get: {
          tags: ["Account"],
          summary: "Phone privileges Ocean can use",
          description: "Every privilege (camera, microphone, location, notifications, clipboard, contacts, Bluetooth and more) with its real browser API and the approved/denied/ask state for this key.",
          operationId: "deviceCapabilities",
          responses: { 200: { description: "The capability catalog with this key's grant state." } },
        },
      },
      "/v1/device/grants": {
        get: {
          tags: ["Account"],
          summary: "List approved and denied privileges for this key",
          operationId: "deviceGrants",
          responses: { 200: { description: "A map of capability id to approved or denied." } },
        },
        post: {
          tags: ["Account"],
          summary: "Approve or deny a privilege",
          operationId: "deviceGrantSet",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["capability"], properties: { capability: { type: "string", example: "camera" }, state: { type: "string", enum: ["approved", "denied", "ask"] } } } } } },
          responses: { 200: { description: "The saved state and the updated grants." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
        delete: {
          tags: ["Account"],
          summary: "Reset every privilege for this key back to ask",
          operationId: "deviceGrantRevokeAll",
          responses: { 200: { description: "Empty grants." } },
        },
      },
      "/v1/device/grants/approve-all": {
        post: {
          tags: ["Account"],
          summary: "Approve every privilege, or a listed subset",
          operationId: "deviceGrantApproveAll",
          requestBody: { required: false, content: { "application/json": { schema: { type: "object", properties: { capabilities: { type: "array", items: { type: "string" } } } } } } },
          responses: { 200: { description: "The updated grants." } },
        },
      },
      "/v1/mail/status": {
        get: {
          tags: ["Mail"],
          summary: "Mailbox connection status",
          operationId: "mailStatus",
          responses: { 200: { description: "Connected state, address and generated account count." } },
        },
      },
      "/v1/mail/inbox": {
        get: {
          tags: ["Mail"],
          summary: "Read the latest messages over IMAP",
          operationId: "mailInbox",
          parameters: [{ name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 30, default: 10 } }],
          responses: { 200: { description: "Messages with uid, from, to, subject, date and seen flag." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/v1/mail/message": {
        get: {
          tags: ["Mail"],
          summary: "Read one message in full",
          operationId: "mailMessage",
          parameters: [{ name: "uid", in: "query", required: true, schema: { type: "integer" } }],
          responses: { 200: { description: "Headers and plain-text body." }, 404: { $ref: "#/components/responses/NotFound" } },
        },
      },
      "/v1/mail/send": {
        post: {
          tags: ["Mail"],
          summary: "Send an email over SMTP",
          operationId: "mailSend",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["to"], properties: { to: { type: "string", example: "friend@example.com" }, subject: { type: "string" }, text: { type: "string" } } } } } },
          responses: { 200: { description: "Sent with the message id." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/v1/mail/aliases": {
        get: {
          tags: ["Mail"],
          summary: "List generated real accounts",
          operationId: "mailAliases",
          responses: { 200: { description: "Generated identities with address, password and signature." } },
        },
        post: {
          tags: ["Mail"],
          summary: "Generate a real deliverable account",
          description: "Mints a plus-address (local+label@domain, delivered straight to the main inbox on Google Workspace and Gmail) or a dot-style local part, with a fresh 18-character password, display name and signature.",
          operationId: "mailAliasCreate",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { label: { type: "string", example: "billing" }, purpose: { type: "string" }, display_name: { type: "string" }, domain: { type: "string", example: "oceangm.shop" }, style: { type: "string", enum: ["plus", "dot"], default: "plus" } } } } } },
          responses: { 201: { description: "The new identity." } },
        },
      },
      "/v1/mail/aliases/{id}": {
        delete: {
          tags: ["Mail"],
          summary: "Remove a generated account",
          operationId: "mailAliasDelete",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Deleted." }, 404: { $ref: "#/components/responses/NotFound" } },
        },
      },
      "/admin/mail": {
        get: {
          tags: ["Admin"],
          summary: "Read mail configuration, presets and generated accounts",
          operationId: "adminMail",
          responses: { 200: { description: "Account (password hidden), provider presets and aliases." } },
        },
        post: {
          tags: ["Admin"],
          summary: "Save the mailbox sign-in",
          description: "Stores the address, app password (encrypted), IMAP and SMTP hosts. Presets: google, outlook, icloud, yahoo, custom.",
          operationId: "adminMailSave",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["address"], properties: { address: { type: "string" }, password: { type: "string" }, preset: { type: "string" }, displayName: { type: "string" }, imap: { type: "object" }, smtp: { type: "object" } } } } } },
          responses: { 200: { description: "Saved." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/admin/mail/test": {
        post: {
          tags: ["Admin"],
          summary: "Test the saved mailbox sign-in over IMAP",
          operationId: "adminMailTest",
          responses: { 200: { description: "{ ok: true, messages } or { ok: false, error }." } },
        },
      },
      "/v1/knowledge": {
        get: {
          tags: ["Chat"],
          summary: "Search Ocean's built-in reference library",
          operationId: "searchKnowledge",
          parameters: [
            { name: "q", in: "query", required: true, schema: { type: "string" }, description: "A question or keywords." },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 12, default: 4 } },
          ],
          responses: { 200: { description: "Matching reference cards with topic, text, tags and score." } },
        },
      },
      "/v1/knowledge/stats": {
        get: {
          tags: ["Chat"],
          summary: "Reference library size and topic breakdown",
          operationId: "knowledgeStats",
          responses: { 200: { description: "Card count per topic." } },
        },
      },
      "/v1/agent": {
        post: {
          tags: ["Agent"],
          summary: "Run a task with tools",
          operationId: "runAgent",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["message"],
                  properties: {
                    message: { type: "string" },
                    workspace: { type: "string", description: "A stable workspace id. Files persist under data/agents." },
                    history: { type: "array", items: { type: "object" } },
                    max_steps: { type: "integer", minimum: 1, maximum: 10, default: 6 },
                    model: { type: "string", default: "ocean" },
                    file_id: { type: "string", description: "An uploaded file to attach to the task and copy into the workspace under uploads/." },
                    file_ids: { type: "array", items: { type: "string" }, description: "Up to six uploaded files to attach and copy into the workspace." },
                    stream: { type: "boolean", description: "When true, answer with server-sent events: ocean.agent.step as each tool finishes, then ocean.agent.done." },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "The reply, every tool step with its real output, and the workspace files." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/v1/agent/files": {
        get: {
          tags: ["Agent"],
          summary: "List a workspace's files",
          operationId: "listAgentFiles",
          parameters: [{ name: "workspace", in: "query", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Every file in the workspace, newest first." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/v1/agent/file": {
        get: {
          tags: ["Agent"],
          summary: "Download a workspace file",
          operationId: "getAgentFile",
          parameters: [
            { name: "workspace", in: "query", required: true, schema: { type: "string" } },
            { name: "path", in: "query", required: true, schema: { type: "string" } },
          ],
          responses: { 200: { description: "The file bytes." }, 400: { $ref: "#/components/responses/BadRequest" }, 404: { description: "No such file." } },
        },
        delete: {
          tags: ["Agent"],
          summary: "Delete a workspace file",
          operationId: "deleteAgentFile",
          parameters: [
            { name: "workspace", in: "query", required: true, schema: { type: "string" } },
            { name: "path", in: "query", required: true, schema: { type: "string" } },
          ],
          responses: { 200: { description: "The file was deleted." }, 400: { $ref: "#/components/responses/BadRequest" }, 404: { description: "No such file." } },
        },
      },
      "/v1/videos/generations": {
        post: {
          tags: ["Generate"],
          summary: "Start a video render",
          operationId: "generateVideo",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["prompt"],
                  properties: {
                    prompt: { type: "string" },
                    model: { type: "string", default: "ocean-video" },
                    image: { type: "string", description: "Optional first frame, as a file id, data URI or https URL." },
                    aspect_ratio: { type: "string", enum: ["16:9", "9:16"], default: "16:9" },
                    resolution: { type: "string", enum: ["360p", "720p", "1080p", "4k", "8k"], default: "720p" },
                  },
                },
              },
            },
          },
          responses: {
            202: { description: "The render is queued. Poll GET /v1/videos/{id}." },
            400: { $ref: "#/components/responses/BadRequest" },
          },
        },
      },
      "/v1/videos/{id}": {
        get: {
          tags: ["Generate"],
          summary: "Poll a video render",
          operationId: "getVideo",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "queued, running, completed or failed, with the file when completed." }, 404: { description: "No such job." } },
        },
      },
      "/v1/files/generate": {
        post: {
          tags: ["Generate"],
          summary: "Generate a real file",
          operationId: "generateFile",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    format: { type: "string", enum: ["pdf", "docx", "xlsx", "pptx", "csv", "tsv", "md", "txt", "html", "json", "svg", "ics", "vcf", "zip"], default: "pdf" },
                    prompt: { type: "string", description: "What the file should contain. The model writes it." },
                    title: { type: "string" },
                    sections: { type: "array", items: { type: "object" }, description: "Pre-built sections: heading, body, bullets." },
                    sheets: { type: "array", items: { type: "object" }, description: "Pre-built sheets: name, rows." },
                    text: { type: "string", description: "Raw contents instead of a prompt." },
                    files: { type: "array", items: { type: "object" }, description: "For zip: [{name, data}]." },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "The file, with a signed download URL." }, 400: { $ref: "#/components/responses/BadRequest" } },
        },
      },
      "/v1/muse": {
        post: {
          tags: ["Muse"],
          summary: "Plan phone actions from one request",
          description: "Ocean Muse turns a request into validated actions the browser hands to Phone, Messages, Mail, Maps, Calendar, Contacts or the share sheet. The server prepares the actions; the phone performs them.",
          operationId: "muse",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["message"],
                  properties: {
                    message: { type: "string", maxLength: 4000, description: "What the person wants done, in their own words." },
                    model: { type: "string", description: "Alias or upstream model for the planner. Defaults to the server default model." },
                    history: {
                      type: "array",
                      maxItems: 10,
                      items: {
                        type: "object",
                        properties: {
                          role: { type: "string", enum: ["user", "assistant"] },
                          content: { type: "string", maxLength: 2000 },
                        },
                      },
                    },
                    device: {
                      type: "object",
                      properties: {
                        platform: { type: "string", description: "iPhone, Android phone, Mac..." },
                        locale: { type: "string" },
                        timezone: { type: "string", description: "IANA timezone, such as Europe/Dublin." },
                        location: {
                          type: "object",
                          properties: {
                            lat: { type: "number", minimum: -90, maximum: 90 },
                            lon: { type: "number", minimum: -180, maximum: 180 },
                            accuracy: { type: "number" },
                          },
                        },
                      },
                    },
                    file_id: { type: "string", description: "A photo or PDF from POST /v1/files. Muse can read it before planning." },
                  },
                },
              },
            },
          },
          responses: {
            200: {
              description: "A spoken reply and the actions the phone can offer.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      object: { type: "string", const: "ocean.muse" },
                      reply: { type: "string", description: "Short spoken text for the person." },
                      follow_up: { type: ["string", "null"], description: "One question when a detail is missing." },
                      actions: {
                        type: "array",
                        maxItems: 5,
                        items: {
                          type: "object",
                          required: ["id", "type", "label"],
                          properties: {
                            id: { type: "string" },
                            type: { type: "string", enum: ["call", "text", "email", "map", "calendar", "reminder", "open", "share", "copy", "contact", "read", "goal", "search", "note"] },
                            label: { type: "string" },
                          },
                          additionalProperties: true,
                        },
                      },
                      goal: { type: ["object", "null"], description: "A proposed goal with title, detail, due and steps." },
                      model: { type: "string" },
                      request_id: { type: "string" },
                    },
                  },
                },
              },
            },
            400: { $ref: "#/components/responses/BadRequest" },
            401: { $ref: "#/components/responses/Unauthorized" },
            429: { description: "The key's rate or daily limit was reached." },
            503: { description: "No planner model is configured." },
          },
        },
      },
      "/v1/creations": {
        get: {
          tags: ["Generate"],
          summary: "List generated media and files",
          description: "Everything this key generated, newest first: images, video, voice, music (hosted and composed WAV/MIDI) and documents. Each item carries a signed url and download_url.",
          operationId: "listCreations",
          parameters: [
            { name: "limit", in: "query", schema: { type: "integer", default: 24, maximum: 100 } },
            { name: "kind", in: "query", schema: { type: "string", enum: ["image", "video", "audio", "pdf", "text", "office"] } },
          ],
          responses: { 200: { description: "Everything this key generated, newest first." } },
        },
      },
      "/v1/chats": {
        get: {
          tags: ["Chats"],
          summary: "List saved chats",
          description: "Saved conversations for this key, pinned first then most recently updated. Each summary carries id, title, preview, message_count, pinned, surface and timestamps.",
          operationId: "listChats",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" }, description: "Search titles and message text" },
            { name: "surface", in: "query", schema: { type: "string", enum: ["playground", "talk"] } },
            { name: "limit", in: "query", schema: { type: "integer", default: 60, maximum: 200 } },
          ],
          responses: { 200: { description: "Chat summaries, pinned first." } },
        },
        post: {
          tags: ["Chats"],
          summary: "Save a new chat",
          description: "Creates a chat from { title?, messages?, model?, surface? }. Without a title it is derived from the first user message.",
          operationId: "createChat",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    title: { type: "string" },
                    model: { type: "string" },
                    surface: { type: "string", enum: ["playground", "talk"] },
                    pinned: { type: "boolean" },
                    messages: { type: "array", items: { type: "object", properties: { role: { type: "string" }, content: { type: "string" } } } },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "The saved chat with its messages." } },
        },
      },
      "/v1/chats/{id}": {
        get: {
          tags: ["Chats"],
          summary: "Read a saved chat",
          operationId: "getChat",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "The full chat." }, 404: { description: "No chat with that id for this key." } },
        },
        patch: {
          tags: ["Chats"],
          summary: "Update a saved chat: rename, pin, or replace its messages",
          operationId: "updateChat",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    title: { type: "string" },
                    pinned: { type: "boolean" },
                    model: { type: "string" },
                    messages: { type: "array", items: { type: "object" } },
                  },
                },
              },
            },
          },
          responses: { 200: { description: "The updated chat." }, 404: { description: "No chat with that id for this key." } },
        },
        delete: {
          tags: ["Chats"],
          summary: "Delete a saved chat",
          operationId: "deleteChat",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Deleted." }, 404: { description: "No chat with that id for this key." } },
        },
      },
      "/v1/feedback": {
        post: {
          tags: ["Rewards"],
          summary: "Rate a reply: up, down, or 2-5 stars",
          operationId: "feedback",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    request_id: { type: "string", description: "The x-request-id (or ocean.request_id) of the reply being rated." },
                    rating: { oneOf: [{ type: "string", enum: ["up", "down"] }, { type: "number" }] },
                    tags: { type: "array", items: { type: "string" } },
                    note: { type: "string" },
                    correction: { type: "string", description: "What the answer should have been. A negative rating with a correction becomes a lesson." },
                    prompt: { type: "string" },
                    reply: { type: "string" },
                    model: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "The stored reward and the updated statistics." } },
        },
      },
      "/v1/rewards": {
        get: {
          tags: ["Rewards"],
          summary: "Reward statistics, learned policy, lessons and recent scores",
          operationId: "rewards",
          responses: { 200: { description: "Statistics and the compiled reward policy." } },
        },
      },
      "/v1/rewards/dataset": {
        get: {
          tags: ["Rewards"],
          summary: "Export rewarded prompt/reply pairs as fine-tune JSONL",
          operationId: "rewardDataset",
          parameters: [
            { name: "format", in: "query", schema: { type: "string", enum: ["json", "jsonl"] }, description: "jsonl returns application/x-ndjson" },
            { name: "limit", in: "query", schema: { type: "integer", default: 500, maximum: 5000 } },
          ],
          responses: { 200: { description: "OpenAI chat-format training rows, one JSON object per line." } },
        },
      },
      "/v1/rewards/train": {
        post: {
          tags: ["Rewards"],
          summary: "Compile the reward policy and training snapshot (admin)",
          operationId: "rewardTrain",
          responses: { 200: { description: "Training summary." }, 403: { $ref: "#/components/responses/Forbidden" } },
        },
      },
      "/v1/teach": {
        post: {
          tags: ["Rewards"],
          summary: "Teach Ocean a lesson",
          operationId: "teach",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["instruction"],
                  properties: {
                    instruction: { type: "string", maxLength: 400 },
                    kind: { type: "string", enum: ["preference", "correction", "style", "fact", "avoid"] },
                  },
                },
              },
            },
          },
          responses: { 201: { description: "The lesson, now part of the system prompt." } },
        },
      },
      "/v1/teaching": {
        get: {
          tags: ["Rewards"],
          summary: "List lessons and the current learned policy",
          operationId: "listTeaching",
          responses: { 200: { description: "Lessons and the prompt text." } },
        },
      },
      "/v1/teaching/{id}": {
        delete: {
          tags: ["Rewards"],
          summary: "Remove a lesson",
          operationId: "deleteTeaching",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Deleted." }, 404: { description: "No such lesson." } },
        },
      },
      "/v1/plans": {
        get: {
          tags: ["Billing"],
          summary: "Subscription plans and limits (public)",
          operationId: "plans",
          security: [],
          responses: { 200: { description: "Free, Plus and Pro plans with prices, limits and features." } },
        },
      },
      "/v1/waitlist": {
        post: {
          tags: ["Billing"],
          summary: "Join the launch waitlist (public)",
          operationId: "waitlist",
          security: [],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["email"],
                  properties: { email: { type: "string", format: "email" }, plan: { type: "string", enum: ["free", "plus", "pro"] } },
                },
              },
            },
          },
          responses: { 201: { description: "Added to the waitlist." } },
        },
      },
      "/v1/checkout": {
        post: {
          tags: ["Billing"],
          summary: "Start a subscription checkout for Plus or Pro",
          operationId: "checkout",
          requestBody: {
            required: true,
            content: { "application/json": { schema: { type: "object", required: ["plan"], properties: { plan: { type: "string", enum: ["plus", "pro"] }, email: { type: "string" } } } } },
          },
          responses: { 200: { description: "A checkout URL when billing is configured, otherwise configured: false." } },
        },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "ocn_live_... or an access-link ses_... token" },
      },
      responses: {
        Unauthorized: { description: "Missing or invalid API key." },
        Forbidden: { description: "The key cannot do that." },
        BadRequest: { description: "The request body is invalid." },
        RateLimited: { description: "Rate limit or quota reached." },
      },
      schemas: {
        ReasoningEffort: {
          type: "string",
          enum: ["none", "minimal", "low", "medium", "high", "xhigh"],
          description: "Maps to Gemini thinking levels. None/minimal turn thinking down; high/xhigh turn it up.",
        },
        Message: {
          type: "object",
          required: ["role"],
          properties: {
            role: { type: "string", enum: ["system", "developer", "user", "assistant", "tool"] },
            content: {
              oneOf: [
                { type: "string" },
                {
                  type: "array",
                  items: {
                    oneOf: [
                      {
                        type: "object",
                        properties: { type: { const: "text" }, text: { type: "string" } },
                        required: ["type", "text"],
                      },
                      {
                        type: "object",
                        properties: {
                          type: { const: "image_url" },
                          image_url: {
                            type: "object",
                            properties: { url: { type: "string" }, file_id: { type: "string" } },
                            required: ["url"],
                          },
                        },
                        required: ["type", "image_url"],
                      },
                      {
                        type: "object",
                        description: "An uploaded file, by id or inline as a data URI. Photos, PDFs, audio, video, text and Office documents are supported.",
                        properties: {
                          type: { const: "file" },
                          file: {
                            type: "object",
                            properties: {
                              file_id: { type: "string", description: "The id returned by POST /v1/files." },
                              filename: { type: "string" },
                              file_data: { type: "string", description: "A data URI, e.g. data:application/pdf;base64,..." },
                            },
                          },
                        },
                        required: ["type", "file"],
                      },
                      {
                        type: "object",
                        properties: {
                          type: { const: "input_audio" },
                          input_audio: {
                            type: "object",
                            properties: {
                              data: { type: "string", description: "Base64 audio." },
                              format: { type: "string", enum: ["wav", "mp3", "aiff", "aac", "ogg", "flac"] },
                            },
                            required: ["data", "format"],
                          },
                        },
                        required: ["type", "input_audio"],
                      },
                    ],
                  },
                },
              ],
            },
            name: { type: "string" },
            tool_call_id: { type: "string" },
            tool_calls: { type: "array", items: { $ref: "#/components/schemas/ToolCall" } },
          },
        },
        ToolCall: {
          type: "object",
          properties: {
            id: { type: "string" },
            type: { type: "string", const: "function" },
            function: {
              type: "object",
              properties: { name: { type: "string" }, arguments: { type: "string" } },
            },
          },
        },
        Tool: {
          type: "object",
          required: ["type", "function"],
          properties: {
            type: { type: "string", const: "function" },
            function: {
              type: "object",
              required: ["name"],
              properties: {
                name: { type: "string" },
                description: { type: "string" },
                parameters: { type: "object", additionalProperties: true },
              },
            },
          },
        },
        ChatRequest: {
          type: "object",
          required: ["messages"],
          properties: {
            model: { type: "string", default: "ocean" },
            messages: { type: "array", items: { $ref: "#/components/schemas/Message" }, minItems: 1, maxItems: 200 },
            temperature: { type: "number", minimum: 0, maximum: 2 },
            top_p: { type: "number", minimum: 0, maximum: 1 },
            top_k: { type: "integer", minimum: 1, maximum: 100 },
            max_tokens: { type: "integer", minimum: 1, maximum: 1000000 },
            max_completion_tokens: { type: "integer", minimum: 1, maximum: 1000000 },
            stream: { type: "boolean", default: false },
            stream_options: {
              type: "object",
              properties: { include_usage: { type: "boolean" } },
            },
            stop: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" }, maxItems: 5 }] },
            seed: { type: "integer" },
            n: { type: "integer", minimum: 1, maximum: 8 },
            presence_penalty: { type: "number", minimum: -2, maximum: 2 },
            frequency_penalty: { type: "number", minimum: -2, maximum: 2 },
            reasoning_effort: { $ref: "#/components/schemas/ReasoningEffort" },
            intellect: {
              type: "string",
              enum: ["auto", "instant", "standard", "deep", "max"],
              default: "auto",
              description: "How much test-time compute to spend. auto classifies the request; instant is one fast pass; standard is one careful pass; deep runs a plan, draft, critique and revision; max adds a two- or three-draft panel, a judge and a final critique.",
            },
            thinking_budget: {
              type: "integer",
              minimum: 0,
              description: "Gemini-native thinking token budget. Overrides reasoning_effort.",
            },
            tools: { type: "array", items: { $ref: "#/components/schemas/Tool" }, maxItems: 128 },
            tool_choice: {
              oneOf: [
                { type: "string", enum: ["auto", "none", "required"] },
                {
                  type: "object",
                  properties: {
                    type: { const: "function" },
                    function: { type: "object", properties: { name: { type: "string" } } },
                  },
                },
              ],
            },
            response_format: {
              type: "object",
              properties: {
                type: { type: "string", enum: ["text", "json_object", "json_schema"] },
                json_schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    strict: { type: "boolean" },
                    schema: { type: "object", additionalProperties: true },
                  },
                },
              },
            },
            fallbacks: {
              type: "array",
              items: { type: "string" },
              description: "Model aliases to try if the primary upstream fails.",
            },
            web: {
              oneOf: [{ type: "boolean" }, { type: "string", enum: ["auto", "off"] }, { type: "object", properties: { query: { type: "string" } } }],
              description: "Live web access. true searches before answering; false skips; auto (the default) searches only when the question needs current facts or contains a URL. Results arrive as evidence in the system prompt and are reported in the x-ocean-web header.",
            },
            image: {
              oneOf: [{ type: "boolean" }, { type: "object", properties: { prompt: { type: "string" }, aspect: { type: "string" }, size: { type: "string" }, n: { type: "integer" } } }],
              description: 'Generate an image alongside the chat reply. Automatic when the last user message asks for a picture, drawing, logo or photo (for example "Draw a sunset over Dublin"); image:false skips it. Streaming replies deliver delta.images; non-streaming replies include choices[0].message.images plus markdown image links.',
            },
            include_thoughts: {
              type: "boolean",
              default: true,
              description: "Ask Gemini to return its thinking (reasoning_content) alongside the answer. The console, Talk, Muse and Studio show it in a collapsible Thought process panel.",
            },
          },
        },
        Usage: {
          type: "object",
          properties: {
            prompt_tokens: { type: "integer" },
            completion_tokens: { type: "integer" },
            total_tokens: { type: "integer" },
            completion_tokens_details: {
              type: "object",
              properties: { reasoning_tokens: { type: "integer" } },
            },
            prompt_tokens_details: {
              type: "object",
              properties: { cached_tokens: { type: "integer" } },
            },
          },
        },
        Choice: {
          type: "object",
          properties: {
            index: { type: "integer" },
            message: {
              type: "object",
              properties: {
                role: { type: "string" },
                content: { type: ["string", "null"] },
                reasoning_content: { type: "string" },
                tool_calls: { type: "array", items: { $ref: "#/components/schemas/ToolCall" } },
                images: { type: "array", items: { type: "object" } },
              },
            },
            finish_reason: {
              type: "string",
              enum: ["stop", "length", "tool_calls", "content_filter", null],
            },
          },
        },
        ChatResponse: {
          type: "object",
          properties: {
            id: { type: "string" },
            object: { type: "string", const: "chat.completion" },
            created: { type: "integer" },
            model: { type: "string" },
            choices: { type: "array", items: { $ref: "#/components/schemas/Choice" } },
            usage: { $ref: "#/components/schemas/Usage" },
            system_fingerprint: { type: "string" },
            ocean: {
              type: "object",
              properties: {
                upstream: { type: "string" },
                provider: { type: "string" },
                latency_ms: { type: "integer" },
                request_id: { type: "string" },
                cached: { type: "boolean" },
              },
            },
          },
        },
        File: {
          type: "object",
          properties: {
            id: { type: "string", example: "file_3f9a1c2e4b6d8a0c" },
            object: { type: "string", const: "file" },
            bytes: { type: "integer" },
            created_at: { type: "integer" },
            filename: { type: "string" },
            purpose: { type: "string" },
            mime_type: { type: "string" },
            kind: { type: "string", enum: ["image", "audio", "video", "pdf", "text", "office"] },
            status: { type: "string", const: "processed" },
          },
        },
        Model: {
          type: "object",
          properties: {
            id: { type: "string" },
            object: { type: "string", const: "model" },
            created: { type: "integer" },
            owned_by: { type: "string" },
            context_length: { type: ["integer", "null"] },
            max_output_tokens: { type: ["integer", "null"] },
            capabilities: { type: "array", items: { type: "string" } },
          },
        },
      },
    },
  };
  // Expose the same operations under /v2 so clients can migrate before 2.0.
  for (const [pathname, item] of Object.entries(spec.paths)) {
    if (pathname.startsWith("/v1/")) spec.paths["/v2" + pathname.slice(3)] = item;
  }
  return spec;
}
