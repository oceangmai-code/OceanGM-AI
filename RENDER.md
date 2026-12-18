# Running OCEAN on Render

Render is a managed host: you give it this repo, it builds the Docker image and
keeps the process running. No server of your own, no tunnel. The public URL is
`https://<service>.onrender.com` until you attach `oceangm.shop`.

The repo already carries `render.yaml`, so the whole service is one Blueprint
deploy. `Dockerfile` installs ffmpeg (needed for 8K video and audio work) and
`docker-entrypoint.sh` takes ownership of the mounted disk before dropping to
the `node` user.

## 1. Put the code in a Git repo

This code is already pushed to
[oceangmai-code/OceanGM-AI](https://github.com/oceangmai-code/OceanGM-AI), so
this step is done. If you fork it or push a copy somewhere else, Render deploys
from any GitHub, GitLab or Bitbucket repo:

```bash
git init
git add .
git commit -m "Ocean AI 1.5"
git branch -M main
git remote add origin https://github.com/<you>/ocean-ai.git
git push -u origin main
```

Private is fine. `data/` is already in `.gitignore`, so your keys, sessions
and uploads never enter the repo.

## 2. Create the service

1. Sign up at [render.com](https://render.com) and connect the Git account.
2. **New → Blueprint**, pick the `ocean-ai` repo. Render reads `render.yaml`
   and shows one web service, `ocean-ai`, with a 1 GB disk at `/var/data`.
3. It asks for the two secrets:
   - `OCEAN_ADMIN_KEY`: paste the owner key you already use
     (`fr_live_...`, at least 16 characters). The console then opens with the
     same key you have today.
   - `GEMINI_API_KEY`: a key from
     [AI Studio](https://aistudio.google.com/apikey). This is the model, the
     images, the voice and the embeddings. `OCEAN_BRAIN_KEY` is accepted as the
     same value under a clearer name.
4. **Apply**. First build takes about three minutes (Alpine + ffmpeg).

No Blueprint? **New → Web Service → Docker**, same repo, Dockerfile path
`./Dockerfile`, health check `/healthz`, then add the four env vars and the
disk by hand under **Advanced** and **Disk**.

### Environment variables

| Key | Value | Why |
|---|---|---|
| `DATA_DIR` | `/var/data` | Where the disk is mounted |
| `OCEAN_ADMIN_KEY` | your `fr_live_...` owner key | Console login survives deploys |
| `GEMINI_API_KEY` | AI Studio key | Model, images, speech, embeddings |
| `PUBLIC_BASE_URL` | `https://oceangm.shop` | Correct URLs in docs and code samples |

Optional brain overrides: `OCEAN_BRAIN_KEY` instead of `GEMINI_API_KEY`,
`OCEAN_BRAIN_BASE_URL` for any OpenAI-compatible endpoint, and
`OCEAN_BRAIN_MODEL` for its model id. With a base URL set, the brain provider
serves `ocean`, `ocean-pro` and `ocean-fast` first.

Optional: `OCEAN_LOG_PROMPTS=off`, `OCEAN_IMAGE_FALLBACK=on`,
`OCEAN_POLLINATIONS_TOKEN` for unlimited fallback images.

Render sets `PORT` itself (default 10000). The server already listens on
`process.env.PORT` at `0.0.0.0`, so leave it alone.

The Blueprint pins `region: oregon` (US West). Change it to `frankfurt` if most
of your users are in Europe; the region can also be changed when you create the
service.

## 3. First boot

Open `https://ocean-ai.onrender.com` and sign in with the owner key. Check
`/healthz` returns `ok` and `/v1/models` lists the aliases. Then:

- **Access → New key** to mint a member key and a data-tester key for this host.
- **Access → Link** on a key to make new `?session=` sign-in links.

Old session links and the old member key pointed at the previous server's key
store, which lives in `data/keys.json` and `data/sessions.json`. They are not
in the repo, so they do not exist on Render. The owner key comes back through
`OCEAN_ADMIN_KEY`; everything else is reissued here.

## 4. Attach oceangm.shop

Do this in three passes, in this order. Render has to know the hostname before
DNS is pointed at it.

### 4a. Add the domain in Render first

In Render: **Settings → Custom Domains → Add Custom Domain**, enter
`oceangm.shop`. Render adds `www.oceangm.shop` too. The row shows the exact
target to use; copy the service's `onrender.com` subdomain, which is
`ocean-ai.onrender.com` unless that name was already taken.

### 4b. Edit the records in Namecheap

`oceangm.shop` is registered at **Namecheap**. Its nameservers currently point
at `ns29.domaincontrol.com` and `ns30.domaincontrol.com`, GoDaddy's pair, so
the live zone is served by GoDaddy's DNS infrastructure and cannot be edited in
Namecheap until the nameservers change. Check **Domain List → oceangm.shop →
Manage → Nameservers**:

- **Custom DNS** with the two `domaincontrol.com` entries: switch it to
  **Namecheap BasicDNS** and save. The **Advanced DNS** tab then becomes the
  live zone. Add the MX and TXT rows below in the same sitting, before
  resolvers start asking Namecheap, so OceanGMAI@oceangm.shop never loses mail.
- **Namecheap BasicDNS** already selected: edit **Advanced DNS** directly.

If you would rather not change nameservers, leave it on Custom DNS and edit the
same records in the GoDaddy zone instead, on the `dcc.secureserver.net` screen
that the Tailor Brands Domains page opens. That needs no DNS change at all.

The zone as checked on 13 December 2026:

| Type | Host | Current value | What to do |
|---|---|---|---|
| A | @ | 13.248.213.45 and 76.223.67.189 | Delete both, add 216.24.57.1 |
| AAAA | @ | none | Leave empty |
| CNAME | www | oceangm.shop | Edit the value to the Render subdomain |
| MX | @ | smtp.google.com (0) | Leave |
| TXT | @ | google-site-verification=... | Leave |
| TXT | _dmarc | v=DMARC1; p=quarantine; ... | Leave |

What to change, in Namecheap's **Advanced DNS** (or the GoDaddy panel if you
left the nameservers on Custom DNS):

1. **A Record**, Host `@`, Value `216.24.57.1`, TTL Automatic → Save.
2. **CNAME Record**, Host `www`, Value `<service>.onrender.com`, the exact
   subdomain Render shows. A hostname cannot hold two CNAMEs, so edit the
   existing row rather than adding a second one.
3. Delete both parked A records on `@`, and delete Namecheap's default
   **CNAME www → parkingpage.namecheap.com** and **URL Redirect `@`** rows if
   they are still there. There are no AAAA records to remove.
4. Remove any forwarding rule. A forward overrides the A record and sends every
   path to one URL.
5. Keep the MX and TXT rows. When moving to Namecheap BasicDNS, recreate
   `MX @ smtp.google.com` (priority 0) and the two TXT rows first; email keeps
   working because only the web records change. Add
   `TXT @ v=spf1 include:_spf.google.com ~all` if Google Workspace sends
   OceanGMAI@oceangm.shop; the zone has no SPF today.

### 4c. Verify

Back in Render, press **Verify**. TLS is issued automatically once the records
resolve, usually within minutes and at most a few hours.

Run `npm run domain` at any point to see the live state without opening a
dashboard: it prints the nameservers, A/AAAA/CNAME/MX/TXT records, the HTTPS
response and a verdict (`parked`, `render`, `serving`).

Ocean's code already treats `https://oceangm.shop` as its public address, so
signed media links, session links, the OpenAPI server URL and every docs sample
switch to the domain the moment it answers. `PUBLIC_BASE_URL` in `render.yaml`
does the same thing explicitly for hosted deploys.

## 5. What it costs

| Plan | RAM / CPU | Disk | Behaviour |
|---|---|---|---|
| Free | 512 MB, under 1 CPU | not supported | Sleeps after 15 min idle; about a minute to wake |
| Starter, $7/mo | 512 MB, 0.5 CPU | yes, $0.25/GB/mo | Always on |
| Standard, $25/mo | 2 GB, 1 CPU | yes | Comfortable for 8K images and video re-encodes |

Pick **Starter** for a personal instance, **Standard** if you use 8K media
regularly. On Free, every deploy or restart wipes the key store, the uploads and
the sessions, because the filesystem is ephemeral.

## 6. Push an update

Render builds from the Git repo, not from a zip upload. To ship a change:

```bash
cd ocean-ai
git add -A
git commit -m "what changed"
git push origin main
```

`autoDeploy: true` in `render.yaml` means Render notices the push, rebuilds the
image and restarts the service. On the dashboard the deploy appears under
**Events**. No button is needed.

If auto-deploy is off, or you want to redeploy the same commit:
**Manual Deploy → Deploy latest commit**. That is also the right move after
changing an environment variable: edit the var, **Save**, then deploy.

There is no zip upload path. If you only have a zip, extract it into the repo,
commit and push. A static site could take a drag-and-drop, but this is a Docker
service.

Check the new build:

```bash
curl https://oceangm.shop/healthz
# {"ok":true,"name":"OCEAN AI","version":"1.7.0",...}
```

Then open the console, **Settings → Brain → Test brain**, and send one chat
message. If the version is the old one, the deploy has not finished; watch the
Events tab.

Two things do not survive a rebuild unless the disk is attached: `data/keys.json`
(member keys and access links) and `data/files`. The admin key comes back from
`OCEAN_ADMIN_KEY`, so you are never locked out.

## 7. Operating it

- **Deploys**: every push to `main` rebuilds and restarts. Without a disk that
  resets data; with the disk, data stays.
- **Logs**: Logs tab, or `render logs -r ocean-ai`.
- **Shell**: Shell tab, or `render ssh ocean-ai`.
- **Backups**: the disk snapshots daily, but also use
  **Settings → Disk → Download snapshot** before big changes.
- **Keep one instance.** Video jobs live in memory for an hour and uploads live
  on the local disk, so do not scale to two instances.
- **Secrets stay in Render.** Never commit `data/`, `.env` or a key. Rotate a
  leaked key in **Access** and replace `GEMINI_API_KEY` in the dashboard.
