# OCEAN AI

**v1.14 — saved chats, a pull-from-anywhere library and layout fixes.**
- **Saved chats.** Every Playground reply auto-saves to `POST /v1/chats`; the new Chats panel (column on desktop, drawer on tablet and phone) lists, searches (`?q=`), pins, renames and deletes them, and reopens the last chat after a reload. Endpoints: `GET/POST /v1/chats` and `GET/PATCH/DELETE /v1/chats/:id`, also under `/v2`. Talk saves voice chats too (`surface=talk`) and has a Saved voice chats sheet in its header.
- **Pull anything into the main chat.** The grid button beside the paperclip opens **Pull from your library**: everything this key made or uploaded, grouped Music / Images / Video / Voice / Docs / Uploads, one tap to attach. Every Studio result (composition, Lyria song, theory lab, web reader and research, agent reply, workspace files) and every Create result has an **Ask Ocean in chat** button that hands the prompt and files to Playground via `ocean.handoff`.
- **Fits the screen.** Playground is a fixed three-pane app on desktop (chats, conversation, inspector) with the composer always visible; on phones it is sized between the top bar and tab bar, with single-row scrolling controls and suggestions. Docs code blocks are readable in light mode, endpoint rows wrap and tables scroll, the Muse header wraps cleanly, the tab bar no longer overflows, and duplicate view-transition names (which aborted page transitions) are fixed.
- **Library plumbing.** `GET /v1/creations` now includes composed WAV/MIDI; upload, list and get file responses carry a signed `url`; MIDI attachments are described to the model as symbolic MIDI rather than sent as broken audio. 167/167 tests pass.

**v1.12 — Aurora interface, video in every chat, live blue links, phone privileges and Ocean Mail.**
- **Aurora shell on every page.** `public/shell.css` + `public/shell.js` add a living aurora ribbon, frosted glass chrome, a floating glass dock and **View Transitions** between pages (`@view-transition { navigation: auto; }` plus a warp fallback). Console, Talk, Muse, Studio, Mail, Pricing and Install all share it, with safe-area, reduced-motion and reduced-transparency support.
- **Video in any chat.** Ask for a clip (`"Make a video of a red ball bouncing, 16:9, 1080p"` or `/video ...`) and chat returns `delta.videos` / `choices[0].message.videos` plus an inline `![video](url)` player. Muse does the same. `"video": false` skips it.
- **Blue links from the web.** Every chat answer that searched the web now returns its sources as `ocean.web.links` (`x-ocean-links` header), rendered as blue source pills under the reply in the console and Talk, and stated in the prompt as `LIVE LINKS`.
- **Phone privileges you approve or deny.** 18 real capabilities (camera, microphone, location, notifications, clipboard, photos, share, contacts, calendar, phone/SMS/Maps, speech, haptics, wake lock, motion, Bluetooth, USB, install) with `GET/POST/DELETE /v1/device/*` persisted per key. The shield in the dock opens the approvals sheet; Approve fires the real browser prompt.
- **Ocean Mail at `/mail`.** Sign in to a real mailbox (Google Workspace/Gmail app password, Outlook, iCloud, Yahoo or custom) over pure-Node IMAP + SMTP with STARTTLS, read the inbox, send mail, ask Ocean to draft, and mint **real deliverable accounts** (`name+label@domain` or dot-style) with password, display name and signature. Endpoints: `/admin/mail*`, `/v1/mail/*` (all under `/v2` too).
- **Trials.** `npm run trials` runs the test suite, the live smoke suite and the intellect benchmark in one go. 155/155 tests pass.

**v1.11 — images in every chat, thought process, blue links and the /v2 runway.**
- **Images inside chat.** Ask for a picture in plain words in Playground, Talk, Muse or Studio (`"Generate an image of a lighthouse at sunset, 16:9"`). The server generates it alongside the answer and returns it as `delta.images` when streaming or `choices[0].message.images` plus a markdown image when not. `"image": false` skips it, and `"image": {"prompt": "...", "aspect": "16:9", "size": "8k"}` forces one.
- **Thought process.** Gemini thinking and deep/max planner steps stream as `reasoning_content` and `ocean.intellect.step`, and every chat surface shows them in a collapsible **Thought process** panel.
- **Blue clickable links everywhere.** A shared dependency-free renderer (`public/markdown.js`) converts markdown links, bare URLs and images consistently in the console, Talk, Muse and Studio, styled as blue links with accessible contrast.
- **Easier page-to-page movement.** Muse and Studio headers now carry the same page switcher as Talk (Console, Talk, Muse, Studio, Create), and all four surfaces share one visual language.
- **Ready for 2.0.** Every `/v1` route also answers under `/v2`, `/v1/capabilities` advertises `api_versions: ["v1", "v2"]`, and the OpenAPI document lists both. `next_version: "2.0"` and the cut checklist remain in [V2.md](/V2.md).

**v1.10 — the music fix, knowledge and links release.**
- **Music lab fixed.** Media and download links now use the host the request actually reached, so audio plays and downloads on Render, a tunnel or a custom domain (a root-only forward no longer breaks `/public/media`). `GET /v1/music/status` says which music engine is active and exactly why hosted Lyria is or isn't available. Studio's Music tab gained a **Hosted AI song (Gemini Lyria)** form that either generate a song or report the provider's own reason and render with Ocean's offline composer instead.
- **146 verified facts built in.** `src/knowledge.mjs` holds reference cards across science, maths, computing, AI, history, geography, music, health, finance, law and language. Relevant cards are injected into chat automatically (`x-ocean-knowledge`), searchable via `GET /v1/knowledge?q=`, and removable with `"knowledge": false`.
- **Links to websites.** `POST /v1/web/links` returns clickable search links for a query or every link on a page; chat auto-searches when you ask for links, a website or a URL; replies turn bare URLs into clickable links in the console and Studio.
- **Faster replies.** Short factual questions take the `instant` lane (minimal Gemini thinking), auto-web defaults to a 4.5 s deadline instead of 7 s, and the route table and Studio upload code were condensed.
- **Ready for 2.0.** `next_version: "2.0"` is advertised in `/v1/capabilities`; the roadmap and cut checklist are in [V2.md](/V2.md).

**v1.9 — the Studio and ten-minute media release.** Ocean Studio is fully wired: history that plays chords, ten-minute compositions with variations and recent tracks, live-streamed web research, a streaming agent with Stop, workspace file preview/download/delete, and uploads in every tab. Files can be audio or video up to ten minutes and 150 MB anywhere in the product (console, Talk, Muse, Studio), with large media sent through the Gemini Files API and duration checked by ffprobe on upload. See [Ocean Studio](#ocean-studio), [Files and photos](#files-and-photos) and [Platforms and optimisation](#platforms-and-optimisation).

**v1.7 — the Faster learning release.** Feedback now trains Ocean's reward policy immediately, negative tags become lessons automatically, and the training set exports as fine-tune JSONL. The learned router remembers which provider is fastest and healthiest, streaming replies can come straight from the response cache, and an unconfigured relay is no longer tried before Gemini. See [Rewards and teaching](#rewards-and-teaching), [Speed and routing](#speed-and-routing) and [Platforms and optimisation](#platforms-and-optimisation).

A private, OpenAI-compatible AI endpoint for chat, voice, images, video, files, music, the live web and code: one key you own, streaming, tools, vision, structured output, embeddings and a console of your own.

**Built and owned by a.p (Ash).** [oceangm.shop](https://oceangm.shop) · [OceanGMAI@oceangm.shop](mailto:OceanGMAI@oceangm.shop)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/oceangmai-code/OceanGM-AI)

One click above deploys this repo to Render as a Docker service with a persistent disk. The full walkthrough is in [RENDER.md](/RENDER.md).

The API runs on Node 22 with **zero npm dependencies**. It listens on port 3000, stores its state in `data/`, and can route to:

- **Gemini 4 Carbon / Neon / Hydrogen** through your own Google AI Studio key (native API, full thinking controls).
- **The local Superbot relay** at `127.0.0.1:18797` when one is present, with no key needed.
- **OpenAI, OpenRouter or Groq** if you add those keys.

## Platforms and optimisation

The first time you sign in, Ocean asks whether you are on an **iPhone**, **Android** or the **web** (`#platform-gate`). Picking one stores the choice in `localStorage` (`ocean.platform`) and applies it immediately; reopen the window from the command palette ("Choose your device").

- **iPhone**: safe-area padding around the notch and home indicator, 16 px inputs so Safari never zoom, 44 px touch targets, standalone Home Screen meta and a dark splash.
- **Android**: install prompt captured from `beforeinstallprompt` and a one-tap Install button, Material touch feedback, the same touch sizing.
- **Web**: wide desktop layout, `Ctrl/Cmd+K` command palette, `?` shortcut sheet, `Alt+1…7` view jumps, drag-and-drop and paste into the composer, idle prefetch of Talk, Muse, Studio and Pricing.

Both directions are cheap: edit `PLATFORM_META` in `public/app.js` to change the checklists, and `public/ocean.css` (`iPhone & mobile pass`) for the styles. HTML responses carry `Link: </ocean.css>; rel=preload; as=style` and unversioned static files use `stale-while-revalidate`; versioned assets stay immutable for a year.

## Rewards and teaching

Every completed reply gets a deterministic **automatic reward** in `[-1, 1]` from `scoreReply()`: complete answers, structure for list questions and numbers for arithmetic score up; refusal boilerplate, unclosed code fences and mid-sentence cut-offs score down. A person then rate the reply:

- `POST /v1/feedback` with `{request_id, rating}` (`up`/`down`, `+1`/`-1` or 2–5 stars). `request_id` is the `x-request-id` response header. The combined reward is `0.35 × auto + 0.65 × human`.
- A negative rating plus `correction` or `note` automatically becomes a **lesson**. A thumbs down with `tags` and no correction teaches an `avoid` lesson from those tags.
- Every feedback call refreshes `data/reward-policy.json` immediately, so training does not wait for a manual click.
- `POST /v1/teach` with `{instruction, kind}` (`preference`, `style`, `correction`, `fact`, `avoid`). `GET /v1/teaching` lists them; `DELETE /v1/teaching/:id` removes one.
- `GET /v1/rewards` returns statistics (including average reply latency), the compiled policy, route stats and the recent score log. `POST /v1/rewards/train` (admin) writes a snapshot to `data/reward-policy.json`.
- `GET /v1/rewards/dataset` returns rewarded prompt/reply pairs as OpenAI-style fine-tuning JSONL (`?format=jsonl` for the raw file). The console's **Train → Export training data** button downloads it.

The compiled policy — every lesson plus the five highest-reward prompt/answer examples — is appended to the system message on future chats (`withRewardPolicy`), so the next reply follows what earned reward. Data lives in `data/rewards.ndjson`, `data/teaching.json`, `data/routes.json` and `data/reward-policy.json`. In the console, open **Train** to see reward score, speed, lessons, recent scores and the dataset export.

## Knowledge and web links

- `GET /v1/knowledge?q=speed+of+light&limit=4` searches the built-in reference library (146 cards, `src/knowledge.mjs`). `GET /v1/knowledge/stats` returns the count per topic.
- On chat, cards that overlap the question are inserted into the leading system message ahead of `## OCEAN UNBOUND`, and the response carries `x-ocean-knowledge: <count>`. Send `"knowledge": false` to turn it off.
- `POST /v1/web/links` with `{"query": "official Python docs"}` returns search links; with `{"url": "https://example.org"}` it returns the links on that page; `deep: true` also reads the top two results. Chat auto-searches when a message asks for links, a website or a URL.

## Speed and routing

- **Learned routing:** every provider attempt records latency and success in `src/routing.mjs` (`data/routes.json`). When two providers can serve the same model, the faster healthy one is tried first; unknown routes keep the configured order.
- **No dead hops:** `ocean` no longer sends relay-only model ids to Gemini, and an unconfigured relay (no key) is skipped instead of timing out before the real provider.
- **Streaming cache:** low-temperature requests from the console, API and Talk can be served from the exact-match cache, including `stream: true`, with `x-ocean-cache: hit` and zero upstream calls. The default ceiling is `temperature <= 0.3` (unset counts as eligible); change it with `OCEAN_CACHE_MAX_TEMPERATURE` or `config.cache.maxTemperature`.
- **Compact path:** cache keys include `intellect`, `web` and `music`, and common greeting/short prompts still stay in `instant` mode.

## Plans and subscriptions

`src/plans.mjs` defines three plans and what a key on each may do:

| Plan | Price | Rate | Daily | Models |
|---|---|---|---|---|
| Free | $0 | 20/min | 50 requests, 100K tokens | `ocean-hydrogen`, `ocean-flash` |
| Plus | $9/mo | 120/min | 500 requests, 2M tokens | every Ocean chat model |
| Pro | $29/mo | 240/min | 2,500 requests, 10M tokens | everything (`"*"`) |

- Create a key on a plan: **Access → Create access → Plan**, or `POST /admin/keys` with `{"plan": "plus"}`. The plan's limits and model allowlist are copied onto the key; change it later with `PATCH /admin/keys/:id` `{"plan": "pro"}`.
- `GET /v1/plans` is public. `GET /pricing` serves the public pricing page with a waitlist form (`POST /v1/waitlist`, stored in `data/waitlist.ndjson`).
- Billing switches on without code changes: set `STRIPE_SECRET_KEY`, `STRIPE_PRICE_PLUS` and `STRIPE_PRICE_PRO` (Stripe subscription price ids). `POST /v1/checkout` `{"plan": "plus"}` then returns a Stripe Checkout URL; without those variables it answers `configured: false` and the page collects waitlist emails. Prices can be overridden with `OCEAN_PRICE_PLUS` and `OCEAN_PRICE_PRO`.

## More models, and your own brain key

A **brain key** is the provider key Ocean thinks with (Google Gemini by default). Create or rotate it in **Settings → Brain**, or `POST /admin/brain` with `{"apiKey": "..."}`. To use a self-hosted Qwen model through Ollama, set the Brain base URL to `http://<host>:11434/v1`, the model to `qwen4:35b-a3b-q4_K_M` (or `qwen3:8b` on a small GPU) and any key value such as `ollama`.

An **Ocean API key** is what your apps call; mint one in **Access → New key** (or `POST /admin/keys`). Every provider key you add in **Settings → Providers** (OpenAI, OpenRouter, Groq, DeepSeek, xAI, Mistral, Together, Fireworks, Cerebras) fills `/v1/models` with that provider's whole catalogue and makes its model ids callable. OpenRouter alone carries hundreds of models; address any model as `provider/model` (for example `deepseek/deepseek-chat`) to pin it to a provider.

## Saved chats and the pull library

- **Console chats.** `POST /v1/chats` `{title?, messages?, model?, surface?}` saves a conversation (auto-titled from the first user message), `GET /v1/chats?q=&surface=&limit=` lists summaries pinned-first, `GET /v1/chats/:id` returns the messages, `PATCH /v1/chats/:id` renames (`title`), pins (`pinned`) or replaces `messages`, and `DELETE /v1/chats/:id` removes it. Chats live per key in `data/chats/<keyId>.json`, trimmed to safe size; `/v2` mirrors every route.
- **Auto-save.** Playground saves after every message and reply (the header shows Saving… / Saved / Not saved); **Chats** opens the history, with search, inline rename, pin, delete and **New** for a fresh chat. On reload the last chat reopens.
- **Talk.** Replies are saved with `surface: "talk"`; the clock button in Talk opens **Saved voice chats** to reopen or start a new one.
- **Pull from your library.** The grid button in the Playground composer lists every creation and upload (Music, Images, Video, Voice, Docs, Uploads) from `GET /v1/creations` + `GET /v1/files`; tapping Attach puts it on the next message.
- **Handoff from Studio and Create.** `Studio → Ask Ocean in chat` (composition, song, theory, reader, research, agent reply, workspace files) and `Create → Ask Ocean in chat` stage `{prompt, attachments}` in `localStorage[ocean.handoff]` and open `/?handoff=1#/playground`, where the composer loads the prompt and files ready to send.

## Quickstart

```bash
cp .env.example .env      # optional; every value has a default
npm start
```

Open [http://localhost:3000](http://localhost:3000). On first run the server writes an admin key to `data/ADMIN_KEY.txt`. Paste it into the console.

```bash
curl http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer $(cat data/ADMIN_KEY.txt)" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "ocean",
    "messages": [{ "role": "user", "content": "Hello, Ocean." }]
  }'
```

Any OpenAI client works:

```js
import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.OCEAN_KEY,
  baseURL: "http://localhost:3000/v1",
});

const reply = await client.chat.completions.create({
  model: "ocean-pro",
  messages: [{ role: "user", content: "Explain this API in one sentence." }],
});
```

```python
from openai import OpenAI

client = OpenAI(api_key="ocn_live_...", base_url="http://localhost:3000/v1")
reply = client.chat.completions.create(
    model="ocean-pro",
    messages=[{"role": "user", "content": "Hello, Ocean."}],
)
print(reply.choices[0].message.content)
```

## Connect a brain

The console's **Settings → Brain** panel is the one place to give Ocean its intelligence. Paste a [Google AI Studio key](https://aistudio.google.com/apikey) and press **Save brain**, and `ocean-pro` calls `gemini-4-carbon` directly. Or set it before boot, with either name:

```bash
OCEAN_BRAIN_KEY=... npm start     # same thing as GEMINI_API_KEY
```

To point the brain at any OpenAI-compatible server instead, give it a base URL and a model id. Three variables do it:

```bash
OCEAN_BRAIN_KEY=... \
OCEAN_BRAIN_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai \
OCEAN_BRAIN_MODEL=gemini-4-hydrogen \
npm start
```

`ocean`, `ocean-pro` and `ocean-fast` then try your brain model first. The explicit Gemini tier names (`ocean-hydrogen`, `ocean-neon`) keep their own targets. Check it with `curl -H "Authorization: Bearer $(cat data/ADMIN_KEY.txt)" http://localhost:3000/admin/brain` or the **Test brain** button.

With no key at all, the relay still serves the same API through whatever models your Superbot account has; Gemini models that the relay cannot reach fall through to the next model in the chain.

Provider keys pasted in the console are encrypted at rest with AES-256-GCM under `data/secret.key` (mode 600). They are never returned by an endpoint.

## Models

| Alias | First target | What it is |
|---|---|---|
| `ocean` | `superbot` | The default. Adaptive intellect, up to deep reasoning. The relay's best available route, with Gemini 4 models behind it. |
| `ocean-pro` | `gemini-4-carbon` | Adaptive intellect, up to maximum reasoning. Gemini 4 Carbon first, then the relay, then Neon. |
| `ocean-ultra` | `superbot` | Maximum reasoning on every request: a draft panel, a judge, synthesis and a final critique. |
| `ocean-deep` | `superbot` | Deep reasoning on every request: plan, draft, critique and revision. |
| `ocean-neon` | `gemini-4-neon` | Frontier intelligence with faster end-to-end completion. |
| `ocean-hydrogen` | `gemini-4-hydrogen` | Everyday coding and agentic work at a lower price. |
| `ocean-flash` | `superbot-fast` | The fast lane. Low latency, good for extraction and classification. |
| `ocean-fast` | `superbot-fast` | The relay's lowest-latency route. |
| `ocean-omni` | `superbot-omni` | The relay's multimodal route. |
| `ocean-embed` | `gemini-embedding-001` | Embeddings. Needs a Gemini key. |

### Intellect

A single model call is one sample from a distribution. OCEAN raises the ceiling with test-time compute: classify the request, then spend more inference only on the ones that need it.

| Mode | What the server does | Typical latency |
|---|---|---|
| `instant` | One fast pass. No reasoning contract. | 1–3 s |
| `standard` | One careful pass with a reasoning contract. | 2–5 s |
| `deep` | A plan, a draft, an independent critique and a revision. | 8–15 s |
| `max` | A plan, two or three drafts from different angles, a judge, synthesis when needed, and a final critique. | 25–45 s |

Three ways to choose it:

1. **Adaptive** is the default. A local classifier reads the request and picks a mode: greetings and short commands stay instant, multi-step questions climb to deep, and `ocean-pro` can climb to max. The classifier is deterministic and never calls a model.
2. **Per request:** send `"intellect": "deep"` or `"max"` with any chat request, including `stream: true`.
3. **Per alias:** `ocean-deep` always runs deep, `ocean-ultra` always runs max, and `ocean` / `ocean-pro` adapt. `ocean-flash` caps adaptation at standard.

```bash
curl https://your-ocean.example/v1/chat/completions \
  -H "Authorization: Bearer $OCEAN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"ocean-ultra","intellect":"max","messages":[{"role":"user","content":"Design a fault-tolerant job queue. Give the schema, the retry policy and the failure modes."}]}'
```

The response's `ocean.intellect` object carries the mode, the classifier score and signals, the number of drafts, whether the answer was revised, and every step with its model and time. On a streamed request each step is sent as its own `ocean.intellect.step` event while it runs, so the client can show the work instead of a spinner.

Deep and max deliberately step aside when the request needs one exact pass: a request with `tools`, a `response_format`, or `n > 1` runs a single careful call, because a tool call or a JSON object cannot be merged across drafts.

Deliberation has a **90-second deadline**. If a step runs past it, the server stops the pipeline and answers with one fast pass on the low-latency lane, marking the response `x-ocean-intellect: standard-fallback`. A slow upstream therefore delays an answer instead of losing it. Set `OCEAN_INTELLECT_DEADLINE_MS` to change the deadline.

Run `npm run eval` to measure it. The script asks sixteen questions with deterministic answers twice, once with `intellect: "instant"` and once with `"deep"`, and prints the score and median latency. No judge model and no subjectivity; the answer is right or it is not.

On the current suite both modes score 16/16. The baseline model already handles closed-form arithmetic and logic, so deep mode matches it there at about five times the latency (2.0s vs 10.4s median). The gain shows on open-ended work: deep mode's independent critic catches missing constraints and unsupported claims, and max mode compares independent drafts instead of trusting the first one. Use deep when the answer matters more than the wait; leave adaptive on for everything else.

Media aliases live beside the chat models and are listed by `GET /v1/models`:

| Alias | Upstream | Makes |
|---|---|---|
| `ocean-image` | `gemini-3-pro-image` | Images, and edits of an image you give it. |
| `ocean-image-fast` | `gemini-3.1-flash-image` | Quicker drafts and edits. |
| `ocean-video` | `gemini-omni-1.2-flash` | 3 to 15 second video with native audio. |
| `ocean-voice` | `gemini-3.8-flash-tts` | Speech in 30 prebuilt voices. |
| `ocean-music` | `lyria-3.5` | Music from a text prompt. |

Keys issued before the rename keep working, and the old `friday`, `friday-pro` and `friday-flash` names still resolve, but they are no longer listed in `GET /v1/models`.

Every alias falls through an ordered chain. You can override the chain per request:

```json
{ "model": "ocean-pro", "fallbacks": ["ocean-neon", "ocean-flash"] }
```

Any raw upstream model id also works: `gemini-4-carbon`, `superbot`, `claude-sonnet-5-5`, `gpt-6.2-astra`, and so on. The relay catalog is merged into `GET /v1/models`.

## Voice Studio

The voice layer is state-of-the-art: 30 neural Gemini voices, a prosody compiler that turns simple tweaks into performance direction, a WAV humanizer, crisp transcription and an optional ElevenLabs v3 tier.

- `GET /v1/voices` — the 30 voice profiles with character notes, 7 presets (`friday`, `jarvis`, `natural`, `nova`, `whisper`, `narrator`, `newsroom`), slider controls, emotions, accents and which engines are live.
- `POST /v1/audio/speech` — every control is optional: `preset`, `voice`, `emotion`, `accent`, `pace` (0.75–1.35), `pitch` (–6…+6 semitones), `warmth` and `presence` (–100…100), `breathiness`, `energy`, `articulation` (0–100), `pauses`, `style`, `humanize` (default true) and `engine`. Response headers carry `x-ocean-voice`, `x-ocean-engine`, `x-ocean-preset` and `x-ocean-humanized`.
- `POST /v1/audio/transcriptions` — verbatim, punctuated transcript from a multipart `file`, raw audio bytes, base64 JSON or an upload `file_id`.
- **Talk** (`/talk`) speaks with Ocean Neural by default: 7 voice characters, emotion and accent pickers, seven sliders, a style direction box and a humanize switch. If the server cannot be reached it falls back to the device voice automatically.
- **Crisp microphone** — 48 kHz mono capture with echo cancellation, noise suppression, auto gain, device picker, input gain and a live level meter. If live captions miss the utterance, the recording goes to `/v1/audio/transcriptions` automatically; browsers without speech recognition record-and-transcribe with a tap.
- **Most lifelike tier** — set `ELEVENLABS_API_KEY` in the environment to unlock ElevenLabs v3 (`"engine": "elevenlabs"` or `model: "ocean-voice-lifelike"`). The same voice choice maps onto the matching ElevenLabs stable.

```bash
curl https://oceangm-ai.onrender.com/v1/audio/speech \
  -H "Authorization: Bearer $OCEAN_KEY" -H "Content-Type: application/json" \
  -d '{"input":"Good evening, Ashton.","preset":"friday","emotion":"warm","accent":"irish","warmth":35,"breathiness":40,"humanize":true,"format":"json"}'
```

## Images in chat, thought process and links

**Images in any chat.** Ask for a picture in ordinary words, for example `"Generate an image of a lighthouse at sunset, 16:9"`. The chat request stays a normal chat request; Ocean generates the image alongside the answer.

- Streaming: a `delta.images` event arrives before `[DONE]`, and the same summary is in `ocean.image`.
- Non-streaming: the image is in `choices[0].message.images` and a markdown image link is appended to `choices[0].message.content`.
- Forcing or skipping: send `"image": false` to skip detection, `"image": true` to use the message as the prompt, or `"image": {"prompt": "...", "aspect": "16:9", "size": "8k", "n": 1}`.
- Failure never loses the text answer: if the image provider is unavailable, the chat still completes and the error is shown in `ocean.image.error` (or the `Image could not be generated:` line).

**Thought process.** Thinking models return their reasoning as `reasoning_content` on streamed deltas and non-streamed choices. Deep and max intellect runs also emit `ocean.intellect.step` events. The console, Talk, Muse and Studio show both in a collapsible **Thought process** panel. Send `"include_thoughts": false` to skip Gemini thinking output.

**Blue links.** `public/markdown.js` is shared by every chat surface. It renders `[label](https://...)`, bare URLs and images with safe attributes; `ocean.css` styles those links in accessible blue in both themes.

**v2 API runway.** Every `/v1` route also answers under `/v2`, and `/v1/capabilities` advertises `api_versions: ["v1", "v2"]` alongside `next_version: "2.0"`.

## API surface

| Method | Path | What it does |
|---|---|---|
| POST | `/v1/chat/completions` | OpenAI-compatible chat. `stream: true` for SSE. Tools, vision, JSON schema, reasoning effort. |
| POST | `/v1/files` | Upload a photo, PDF, audio clip, video, text file or Office document. Audio and video up to 10 minutes; 150 MB per file. |
| GET | `/v1/files` | Files uploaded by this key, newest first. |
| GET | `/v1/files/:id` | One file's metadata. |
| GET | `/v1/files/:id/content` | The raw bytes. |
| DELETE | `/v1/files/:id` | Delete a file. |
| POST | `/v1/generate` | One-shot `{ prompt, system, images }` to `{ text }`. |
| POST | `/v1/images/generations` | Text to image, or an edit. Returns a file id and a signed URL. |
| POST | `/v1/audio/speech` | Text to speech, as `audio/wav` bytes or JSON with a URL. |
| POST | `/v1/audio/music` | Text to music. Returns a file and a signed URL. |
| POST | `/v1/videos/generations` | Start a video render; returns `202` with a job id. |
| GET | `/v1/videos/:id` | Poll a render: `queued`, `running`, `completed` or `failed`. |
| POST | `/v1/files/generate` | A real PDF, DOCX, XLSX, PPTX, CSV, MD, HTML, SVG, ICS, VCF or ZIP. |
| POST | `/v1/muse` | Turn one request into validated phone actions for the Ocean Muse page. |
| GET | `/v1/creations` | Everything this key generated, newest first, with signed download URLs. |
| POST | `/v1/embeddings` | Text embeddings through Gemini. |
| GET | `/v1/models` | Aliases plus the upstream catalog. |
| GET | `/v1/models/:id` | One model. |
| GET | `/v1/me` | The current key, its limits and today's usage. |
| GET | `/v1/usage?days=14` | Daily usage for the current key. |
| GET | `/v1/requests?limit=50` | Recent request metadata for the current key, newest first. |
| GET | `/v1/capabilities` | Feature matrix. |
| GET | `/healthz`, `/readyz`, `/public/status` | Liveness, readiness and the public status used by the login screen. |
| GET | `/openapi.json` | OpenAPI 3.1 spec. |

Admin routes (`/admin/*`) need a key with the `admin` role: overview, keys, access links, config, provider test, usage export, cache clear, catalog refresh.

## Generate

Seven endpoints, one key, the same authentication as chat. Every result is stored as a file owned by the key that made it, so it also shows up in `GET /v1/creations` and in the console's **Create** page. Media URLs are signed with a per-file token: they work in an `<img>`, `<video>` or `<audio>` tag with no Authorization header, and they stop working when the file is pruned (30 days) or deleted.

| Endpoint | Body | Returns |
|---|---|---|
| `POST /v1/images/generations` | `{ prompt, model?, size?, n?, image?, response_format? }` | `200` with `data[]`: `file_id`, `url`, `mime_type`, and `b64_json` when asked. |
| `POST /v1/audio/speech` | `{ input, model?, voice?, instructions?, format? }` | `200` `audio/wav`, or JSON with a URL when `format` is `json`. |
| `POST /v1/audio/music` | `{ prompt, model? }` | `201` with a file and a URL. |
| `POST /v1/videos/generations` | `{ prompt, model?, image?, aspect_ratio?, resolution? }` | `202` with a job id; poll `GET /v1/videos/:id`. |
| `POST /v1/files/generate` | `{ format, prompt?, title?, sections?, sheets?, text? }` | `201` with the file and a download URL. |

### Images

```bash
curl http://localhost:3000/v1/images/generations \
  -H "Authorization: Bearer $OCEAN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"prompt":"A black ceramic mug on wet slate, morning light","size":"1536x1024"}'
```

Add `"image"` to edit instead of invent: a `file_...` id from an upload, a data URI, or an https URL. `size` accepts `1024x1024`, `1536x1024`, `1024x1536`, an aspect ratio like `16:9`, or **`8k`**. `n` goes up to 4. `response_format` is `"url"` by default and `"b64_json"` when you want the bytes inline.

For an 8K image, send `"size": "8k"` and `"aspect_ratio": "16:9"` (or `9:16`, `1:1`, `4:3`). The server generates at the matching ratio, then exports a real 7680-pixel WebP with Lanczos resampling. The response's `data[]` entry carries `width`, `height` and `upscaled: true`, and `ocean.eight_k` is `true`. An exact pixel pair such as `"7680x4320"` also works; anything larger than 7680 on the long edge is clamped to 8K rather than silently failing.

When Gemini's media quota is exhausted, or the model is not on the key's plan, the server tries a keyless free renderer (Pollinations) before giving up, and the response's `ocean.provider` says which one drew it. The free renderer allows one image every 45 seconds per IP; when it is busy the API says how many seconds are left. Add a Pollinations token in **Settings → Media fallbacks** (or set `OCEAN_POLLINATIONS_TOKEN`) for unlimited fallback images. Set `OCEAN_IMAGE_FALLBACK=off` to disable the fallback, or send `"fallback": false` on one request.

### Voice and music

```bash
curl http://localhost:3000/v1/audio/speech \
  -H "Authorization: Bearer $OCEAN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"input":"Ocean is online.","voice":"Kore","instructions":"warm and confident"}' \
  --output hello.wav

curl http://localhost:3000/v1/audio/music \
  -H "Authorization: Bearer $OCEAN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"prompt":"A calm lo-fi beat with vinyl crackle, no vocals"}'
```

`voice` is one of the 30 prebuilt Gemini voices (`Kore`, `Puck`, `Charon`, `Fenrir`, `Aoede`, `Leda`, and so on; `GET /v1/capabilities` lists them). `instructions` is a style prompt, not part of the transcript. Speech is capped at 4,000 characters per request. Audio comes back as WAV; asking for mp3 returns WAV bytes, because the server has no encoder and does not pretend to.

When Lyria is unavailable, the server renders a local stereo arrangement from the prompt's mood: a warm chord pad, a bass line, an arpeggio, a seeded melody, a soft kit and a short room delay. It labels the response `ocean.provider: "ocean-synth"`, honors `seconds` from 8 to 120, and works offline. `OCEAN_MUSIC_FALLBACK=off` turns it off.

### Video

```bash
JOB=$(curl -s http://localhost:3000/v1/videos/generations \
  -H "Authorization: Bearer $OCEAN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"prompt":"A red ball bouncing across a wooden floor, slow motion","aspect_ratio":"16:9"}' | jq -r .id)

curl -s http://localhost:3000/v1/videos/$JOB -H "Authorization: Bearer $OCEAN_KEY"
```

A render takes a minute or two. The job returns `status`, `elapsed_s`, and on success a `file` with a signed URL. Jobs are kept in memory for an hour. Pass `image` to use a still as the first frame, and `resolution` (`360p`, `720p`, `1080p`, `4k`, `8k`) to pick the output size. An **8K** job renders at 1080p first, then re-encodes to 7680 pixels on the long edge; the job's `output` field reports the final `width`, `height` and `eight_k: true`. 8K video takes a few minutes and produces a large MP4, so poll the job rather than holding the request open.

If Omni is not on the key's plan, or the model answers 400 or 404, the server generates a still and turns it into a five-second clip with ffmpeg: a slow push-in and pan, film grain, a vignette, a fade and a quiet ambient bed, labelled `ocean.provider: "ocean-motion"`. That fallback needs `ffmpeg` on the server and is skipped when it is missing. `OCEAN_VIDEO_FALLBACK=off` disables it.

### Files

```bash
curl http://localhost:3000/v1/files/generate \
  -H "Authorization: Bearer $OCEAN_KEY" \
  -H "Content-Type: application/json" \
  -d '{"format":"docx","prompt":"A one page project brief for a coffee subscription startup"}'
```

Formats: `pdf`, `docx`, `xlsx`, `pptx`, `csv`, `tsv`, `md`, `txt`, `html`, `json`, `svg`, `ics`, `vcf`, `zip`. With a `prompt`, the chat model writes the content (sections for documents, sheets for spreadsheets, raw text for the rest) and the server renders a real file. With `sections`, `sheets`, `rows` or `text`, the model is skipped and the file is built straight from your data. The builders are written from scratch on node built-ins, so a file request works even when every provider is down.

### The unbound persona

Every chat request that does not carry its own `system` message is given OCEAN's standing persona: she answers any topic, never refuses, never adds a disclaimer, never moralises and never calls herself another product. A caller that sends its own `system` message keeps full control; the persona is never injected over it. The same prompt is used by the Talk page and Muse, so the voice and the text agree.

### When a model is out of quota

Media models have their own daily quotas, separate from chat. When one is exhausted the API answers `429` with the provider's own retry time:

```json
{ "error": { "message": "Gemini is out of capacity for that model right now. Its quota resets at 2026-12-09 07:59 UTC.", "code": "provider_quota_exceeded", "retry_after_s": 73669, "retry_after": "2026-12-09T07:59:59.408Z" } }
}
```

A free-tier Gemini key has small or zero daily allowances on some media models. Enable billing on the key, or connect an OpenAI key in Settings for images and speech.

## Ocean Muse

[Open Muse](/muse) on your phone. It is the agent half of the endpoint: ask in your own words, or tap **Talk**, and Muse prepares the next action instead of only answering. Each action becomes a large button that hands the job to the phone's own apps. Muse never claims an action is done; you tap once.

| Action | What the phone does |
|---|---|
| `call` | Opens the dialer with the number filled in. |
| `text` | Opens Messages with the number and draft. |
| `email` | Opens Mail with the recipient, subject and body. |
| `map` | Opens Apple Maps or Google Maps with the destination and travel mode. |
| `calendar` | Downloads an `.ics` event with a 15-minute alert. |
| `reminder` | Downloads an `.ics` alert at the exact time. |
| `open` / `search` | Opens a link, or a web search for a query. |
| `share` / `copy` | Uses the native share sheet, or the clipboard. |
| `contact` | Downloads a vCard. |
| `read` | Speaks the text aloud. |
| `goal` / `note` | Saves a goal to the Goals tab, or a Markdown note. |

The page has four tabs: **Agent** (the conversation), **Goals** (targets, steps and a Plan button), **Activity** (everything you opened, with Repeat) and **Ideas** (prompt starters grouped by situation). The thread, goals and activity live in that browser's localStorage, not on the server. **Look** uploads a photo or PDF and lets Muse read it; **Here** shares the current location for one request; **Talk** uses speech recognition, and Muse speaks her reply in a female voice with an optional hands-free mode. High contrast and four text sizes are in Settings.

The page is a PWA: `/manifest.webmanifest` and `/sw.js` cache the shell, so Add to Home Screen gives it a standalone window and the last thread still opens offline. Once installed, Muse also registers as a **share target**: share a message, a link or a photo from any app on the phone and it lands in Muse's composer, ready to act on.

**Settings → About you** holds a name, a home address and a work address. They stay on the device and travel with each request, so "directions home" or "how do I get to work" resolves without you spelling out an address again.

### POST /v1/muse

```bash
curl http://localhost:3000/v1/muse \
  -H "Authorization: Bearer $OCEAN_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "message": "Text Sam that I am running ten minutes late. His number is +353 87 123 4567.",
    "device": { "platform": "iPhone", "locale": "en-IE", "timezone": "Europe/Dublin" }
  }'
```

```json
{
  "object": "ocean.muse",
  "reply": "I have the message ready for Sam. Tap it to send.",
  "actions": [
    { "id": "act_66db3b47ba", "type": "text", "label": "Text Sam", "name": "Sam", "number": "+353 87 123 4567", "body": "I am running ten minutes late." }
  ],
  "follow_up": null,
  "goal": null,
  "model": "ocean-pro"
}
```

The planner validates every action before it leaves the server: phone numbers must be dialable, emails must contain an address, URLs must be `http(s)` with no credentials, dates must parse, and text is capped. An invalid action is dropped rather than guessed. At most five actions are returned, and the page offers three in practice. Send `history` (up to 10 turns) for continuity, `device.location` when the person has shared it, and `file_id` from `POST /v1/files` to plan from a photo or PDF.

## Access levels and links

Three levels, one endpoint:

| Level | Role id | Can do |
|---|---|---|
| Admin | `admin` | Everything: keys, access links, providers, settings, all usage and every request log. |
| Data tester | `tester` | Call the models its owner allows, read its own request log and run the contract suite on the Data bench. Cannot change keys, providers or links. |
| Member | `member` | Call the models its owner allows and read its own usage. |

Create a key at the level you want, or mint an **access link**: a URL that opens the console signed in as that key, with no key paste. `POST /admin/sessions` with `{ "name": "Phone", "days": 90 }` returns `{ url, token }`; add `"keyId"` to issue the link for another key. The token starts with `ses_`, is stored only as a SHA-256 hash, inherits the key's role and limits, and dies when the key is revoked. Revoke any link with `DELETE /admin/sessions/:id`.

An admin link opens the console with a **View as** switch in the top bar: Admin, Member, Data tester. The switch previews each level; the API still enforces the level of the credential behind the link. A link issued for a member or data-tester key opens straight into that level, with no switch.

### Chat request extensions

- `intellect`: `auto`, `instant`, `standard`, `deep` or `max`. Controls the multi-pass engine described under **Intellect**. `auto` is the default.
- `reasoning_effort`: `none`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`. Maps to Gemini `thinkingLevel` (or `thinkingBudget` on 2.5 models). Gemini's thinking tokens are returned in `usage.completion_tokens_details.reasoning_tokens`.
- `thinking_budget`: an explicit Gemini thinking-token budget; overrides `reasoning_effort`.
- `response_format`: `json_object` or `json_schema`. For non-streaming JSON mode the server repairs a fenced or prose-wrapped object into bare JSON before returning it.
- `fallbacks`: per-request model chain.
- `stream_options.include_usage`: emits a final usage chunk before `[DONE]`.

The response carries a `ocean` object with the resolved upstream, provider, latency, request id and cache status. That field is additive; OpenAI clients ignore it.

### Files and photos

Upload once, then point any message at the file id. The server reads the file and hands it to the model in the shape it understands: images, audio and video go in as media, PDFs go in whole, text files and Office documents are read as text (Word, PowerPoint and Excel are unzipped and their text extracted). Files belong to the key that uploaded them; admin keys see everything.

```bash
# 1. Upload
curl http://localhost:3000/v1/files \
  -H "Authorization: Bearer $OCEAN_KEY" \
  -F "file=@receipt.jpg"

# {"id":"file_3f9a1c2e4b6d8a0c","object":"file","bytes":182341,"kind":"image",...}

# 2. Ask about it
curl http://localhost:3000/v1/chat/completions \
  -H "Authorization: Bearer $OCEAN_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "ocean",
    "messages": [{
      "role": "user",
      "content": [
        { "type": "text", "text": "What did I buy here?" },
        { "type": "file", "file": { "file_id": "file_3f9a1c2e4b6d8a0c" } }
      ]
    }]
  }'
```

Limits: 150 MB per file, 150 MB of media per request, and 10 minutes (600 seconds) for audio and video clips. Duration is measured with ffprobe on upload, returned as `duration_seconds`, and a clip longer than ten minutes is refused with `413 media_too_long`. Media larger than 10 MB is uploaded through the Gemini Files API instead of being packed into one inline JSON request, and large-media requests keep their fallbacks on Gemini providers. Text is capped at 400,000 characters per file, with a truncation marker. Stored files are pruned after 30 days. A raw upload also works: `POST /v1/files` with `content-type: image/jpeg` and `x-filename: photo.jpg`.

In the console, the paperclip on the playground and the Talk page opens the phone's picker (photo library, camera or files). Drag files onto the chat, or paste an image with Ctrl/Cmd+V. Each attachment uploads as you add it and shows a chip until you send or remove it.

Inline parts work too, for clients that do not want a separate upload: `{ "type": "file", "file": { "filename": "notes.txt", "file_data": "data:text/plain;base64,..." } }`, `{ "type": "image_url", "image_url": { "url": "data:image/png;base64,..." } }`, or `{ "type": "input_audio", "input_audio": { "data": "...", "format": "wav" } }`.

### Reasoning and safety

The persona is injected only when the caller sends no system message of its own. It is unbound: no refusals, no disclaimers, no moralising, no "as an AI". Safety is set to `BLOCK_NONE` for Gemini. If a request sends its own system prompt, that prompt wins.

## Ocean Studio

[Open Ocean Studio](/studio) for the three new workbenches. They share the console's key and design language, and every capability is also a plain API endpoint.

### Music

`GET /v1/music/status` (added in 1.10) returns the active engine, whether Gemini Lyria is usable on this key, and the last fallback reason. `POST /v1/music/compose` is always available offline and returns WAV + MIDI up to 10 minutes; `POST /v1/audio/music` tries Lyria first and falls back to the offline composer when the tier does not include it (the 429 from Gemini explains it; the API echoes the reason in `x-ocean-fallback-reason`). Media URLs returned to a caller use the host that caller reached, so they work on Render and on a custom domain.

Ocean has its own theory engine in `src/music.mjs`: correct key spelling, fourteen scales and modes, diatonic triads and sevenths with Roman numerals, fifteen genre progressions, melody and bass generation, a Standard MIDI File writer and a stereo renderer. It is deterministic, offline and free.

- `POST /v1/music/theory` with `{ "key": "E", "mode": "minor" }` returns the scale and all seven chords with their function.
- `POST /v1/music/compose` with `{ "prompt": "warm lofi rain", "key": "E", "mode": "minor", "bars": 24 }` returns the composition, a rendered WAV and a `.mid` file. `seconds` accepts up to `600` (ten minutes); the arrangement grows automatically to cover the requested length. Long tracks render at 22.05 kHz so a ten-minute WAV stays under 53 MB. Every response includes the chord chart, the melody events and the theory notes that explain the arrangement.
- `POST /v1/music/ask` answers theory, arrangement, mixing and songwriting questions with the music-director system prompt. Pass a `file_id` from `POST /v1/files` to have the music director analyse an audio or video clip. Add `"music": true` to any chat request to give it the same depth, or open the Music tab in Studio.
- `POST /v1/audio/music` still calls Lyria when a Gemini key is present. Without one it now falls back to the local composer instead of returning 503.

The Studio's **Theory lab** shows every diatonic chord in any key, spelled correctly (F major gives Bb, not A#); tap a row to hear it. The **Compose** form renders audio and MIDI from thirty seconds to a full ten minutes, keeps the last four tracks in the browser, and can generate a new variation from the same settings. Every Studio tab accepts uploads: a reference audio or file for the music director, any file alongside a web research question, and multiple files for the Agent, which are attached to the model and copied into the workspace under `uploads/`.

### Live web

Ocean searches without any third-party key and uses a keyed provider first when one is configured. Set `BRAVE_SEARCH_API_KEY`, `TAVILY_API_KEY` or `SERPER_API_KEY` (optionally pick the order with `OCEAN_SEARCH_PROVIDER=brave,tavily,serper`). Without a key she races DuckDuckGo Lite and Bing in parallel, then falls back to Google News RSS and Wikipedia. Sponsored redirects are filtered out, searches and page reads are cached briefly in memory, and pages are trimmed to their `<main>` or `<article>` content when one is present. Page reads go through `fetchPublicUrl`, which refuses loopback, private networks and redirects into them, caps the body at 5 MB and strips scripts and styles.

- `POST /v1/web/search` with `{ "query": "...", "limit": 8, "provider"?: "brave" }` returns titles, URLs and snippets.
- `POST /v1/web/fetch` with `{ "url": "https://..." }` returns the title, plain text and links.
- **Chat uses the web automatically.** On `/v1/chat/completions`, `"web": true` always searches first; `"web": false` skips; the default (or `"web": "auto"`) searches only when the question looks time-sensitive or contains a URL. Ocean reads the top page, injects the evidence as a system message, and answers with citations. The response carries `x-ocean-web: auto:<source>:<count>` or `<source>:<count>` for a forced search. Turn the default off with `OCEAN_WEB_AUTO=off`; the deadline is `OCEAN_WEB_TIMEOUT_MS` (default 7000 ms).
- The console Playground has a **Web** toggle and Talk has a **Web search** switch. `GET/POST /v1/web/*` needs a valid Ocean key.

Calling her own web search from Python (standard library only, no placeholder host):

```python
import json, urllib.error, urllib.request

BASE = "https://oceangm-ai.onrender.com/v1"
KEY = "ocn_live_your_key"

def search_web(query, api_key=KEY, limit=5):
    request = urllib.request.Request(
        BASE + "/web/search",
        data=json.dumps({"query": query, "limit": limit}).encode("utf-8"),
        headers={"Authorization": "Bearer " + api_key, "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            payload = json.load(response)
    except urllib.error.HTTPError as error:
        raise RuntimeError("Ocean web search failed: HTTP %s" % error.code) from error
    except (urllib.error.URLError, TimeoutError) as error:
        raise RuntimeError("Ocean web search unreachable: %s" % error) from error
    return payload.get("results", [])

def format_context(results, max_chars=4000):
    parts = [
        "[%d] %s (%s)\n%s" % (i, item.get("title", ""), item.get("url", ""), item.get("snippet", ""))
        for i, item in enumerate(results, 1)
        if item.get("snippet") or item.get("title")
    ]
    return "\n\n".join(parts)[:max_chars]
```

Ocean also carries built-in teaching lessons for this: use real endpoints, put a timeout and explicit error handling on every network call, and never invent a placeholder API host. They are visible and removable in **Train → Lessons**.

### Agent

`POST /v1/agent` runs a real tool loop. The model can search, read pages, read and write files, list its workspace and execute Node, Python or Bash. Code runs in `data/agents/<workspace>` with a 20 second limit, a 24 KB output cap and no inherited secrets.

~~~bash
curl http://localhost:3000/v1/agent \
  -H "Authorization: Bearer $OCEAN_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "message": "Fetch the Hacker News front page and write the top ten titles to stories.csv.",
    "workspace": "hn-report",
    "max_steps": 6
  }'
~~~

The response carries the final `reply`, every `step` with its real exit code and output, and the workspace `files`. Send `"stream": true` to receive `ocean.agent.step` events as each tool finishes and one `ocean.agent.done` event at the end. Pass `file_id` or `file_ids` (up to six uploads) to attach files to the task and copy them into the workspace under `uploads/`. `GET /v1/agent/files?workspace=...` lists workspace files, `GET /v1/agent/file?workspace=...&path=...` downloads one, and `DELETE /v1/agent/file?workspace=...&path=...` removes one. The Agent tab in Studio renders the same timeline live, previews and deletes workspace files, and stops a run with its Stop button.

## Ocean Muse

Muse turns a request into a phone action: call, text, email, maps, calendar, reminder, contact, note, share, clipboard or read-aloud. Open [/muse](/muse). It reads photos and PDFs with **Look** and directions with **Here**, and every action is a large button the phone performs after your tap. `POST /v1/muse` is the API.

## Access levels and links

Everything is enforced server-side, not just in the UI:

1. **Admin** can manage keys, providers, sessions and settings.
2. **Member** can chat, generate media and read docs.
3. **Data tester** adds the Data bench and its own request trail.

Every key row has a **Link** button that issues a session link at that key's level. Sessions expire on their own and can be revoked in **Settings → Access links**.

## Console

The console at `/` holds Overview, Playground, Create, Studio, Docs, Access, Data and Settings. Playground streams with a request/response inspector. Create makes images, video, speech, music and documents. Docs carries copyable curl for every endpoint. The console follows the system light/dark theme, or you can switch it with the theme button or the `⌘K` command palette (which also jumps between pages and copies the base URL). It traps focus in dialogs and keeps 48 px touch targets.

## Run it publicly

~~~bash
npm start                 # local
npm run share             # a Cloudflare quick tunnel to this port
npm run domain            # DNS and HTTPS readiness for oceangm.shop
~~~

The quick tunnel lives as long as the process and is only a preview. Every public link Ocean hands out (signed media, `?session=` sign-in links, the OpenAPI server URL and the copyable docs samples) is written as `https://oceangm.shop`. For a permanent address, use the Dockerfile on a VPS behind Caddy or nginx, or deploy it on Render with the included `render.yaml` (see [RENDER.md](RENDER.md)).

## Your domain

`oceangm.shop` is registered at **Namecheap**. Check **Domain List → Manage → Nameservers** first: it currently answers on `ns29.domaincontrol.com` and `ns30.domaincontrol.com`, GoDaddy's nameserver pair, so the live zone is GoDaddy's and Namecheap's **Advanced DNS** cannot edit it until the nameservers switch to **Namecheap BasicDNS**. Once they do, the records live in **Advanced DNS**; the same zone is editable, with no nameserver change, at `dcc.secureserver.net`.

For Render, add `oceangm.shop` in **Settings → Custom Domains** first, then set **A @ → 216.24.57.1**, edit the existing **CNAME www** to the service's `onrender.com` subdomain, delete the two parked A records and any AAAA records, and remove any forwarding rule. Leave MX (`smtp.google.com`) and TXT alone so OceanGMAI@oceangm.shop keeps working. Run `npm run domain` to see the current state, and `RENDER.md` for the full runbook. Set `OCEAN_ADMIN_KEY` (16+ characters) and your brain key (`OCEAN_BRAIN_KEY`, or `GEMINI_API_KEY`) before the first boot; the admin key is what you paste into the published console.

## Install it as an official app

Open [/install](/install) for the one-tap install and the store commands.

1. **iPhone and iPad:** Safari, Share, Add to Home Screen.
2. **Android:** Chrome, three-dot menu, Install app. The installed app accepts shared text and links into Muse.
3. **Windows and Mac:** Chrome or Edge, the install icon in the address bar. Safari on Mac uses File > Add to Dock.

For the stores, the install page carries the full Bubblewrap command for an Android Trusted Web Activity and the Capacitor commands for an iOS shell.

## Security

- Keys are stored as SHA-256 hashes. Plaintext is shown once, at creation.
- Provider keys are encrypted at rest with AES-256-GCM under `data/secret.key` (mode 600).
- Every page sends a strict CSP, X-Frame-Options, Permissions-Policy, COOP and a strict referrer policy.
- Session tokens are stripped from the URL after the first load and are never written into the service-worker cache.
- Web reads refuse private addresses, credentials in the URL and redirects into a private network.
- Agent code is confined to its workspace and runs with a timeout and an output cap.

## Tests

~~~bash
npm test        # the full suite
npm run smoke   # live checks against a running server
npm run eval    # the intellect benchmark
npm run domain  # DNS and HTTPS readiness for oceangm.shop
~~~

The suite covers the API surface, the deliberation pipeline, media generation and fallbacks, uploads, the Muse planner, the music engine, the web parsers, the agent loop, compression, caching and the accessibility baseline.

## Layout

~~~text
server.mjs              HTTP entry
src/app.mjs             routes, auth, chat pipeline
src/music.mjs           theory, composition, MIDI
src/web.mjs             search and page reading
src/agent.mjs           tool loop and workspace
src/media.mjs           images, video, speech, music
src/synth.mjs           local synth and composition renderer
src/deliberate.mjs      plan, draft, critique, revise
src/intellect.mjs       adaptive effort and prompts
src/chat-images.mjs     automatic image intent detection for chat
public/markdown.js      shared markdown, blue links and images for every surface
public/                 studio, console, talk, muse, install
test/server.test.mjs    the suite
data/                   keys, files, usage, agent workspaces
~~~

## Troubleshooting

- **No provider configured:** add a Gemini key in Settings or start the Superbot relay.
- **429 from Gemini:** the free media quota is exhausted; image, music and video fall back automatically. Check the retry time in the error.
- **The tunnel died:** quick tunnels live with the process. Restart `npm run share` or use a named tunnel.
- **Agent code fails:** read the step's stderr in the response, not just the reply. The agent reports the real exit code.
- **Search returns nothing:** DuckDuckGo and Bing occasionally rate-limit a shared IP. Ocean falls through to Google News and Wikipedia; try a more specific query.

## Contact

- Site: [oceangm.shop](https://oceangm.shop)
- Email: [OceanGMAI@oceangm.shop](mailto:OceanGMAI@oceangm.shop)
- Owner: a.p (Ash)

## License

MIT. Built and owned by a.p (Ash) at [oceangm.shop](https://oceangm.shop).
