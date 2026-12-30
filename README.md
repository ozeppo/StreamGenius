# StreamGenius

Your own music streaming server. Point it at a folder with music and listen in the browser, on your phone or on your computer. It runs on your hardware, needs no outside account and keeps your files where they are.

![Home screen](docs/home.png)

## What it does

- **Streams your files** as they are, or converted to Opus or AAC when you are away from home. The next track is prepared ahead, with optional crossfade and even loudness.
- **AI Shuffle** orders a playlist so that neighbouring tracks share sound and mood. It listens to the audio and reads the lyrics, so a song about losing someone does not land next to a party track on the same beat. A mood slider, radio and daily mixes work on the same analysis.
- **Search by description**, such as "quiet piano for the evening", using a sound model that runs on your own server.
- **Lyrics**, from the file, from an `.lrc` file next to it, or from LRCLIB if you turn that on.
- **Accounts** with invite links, two roles and separate permissions for uploading, editing and downloading.
- **Server screens** for storage, background jobs, folders, backups and who is listening.
- **Installs like an app** on a phone or computer, and keeps chosen playlists and albums for listening offline.

| Playlist with AI Shuffle | Player with lyrics |
| --- | --- |
| ![Playlist](docs/playlist.png) | ![Player](docs/player.png) |

![Phone](docs/phone.png)

## Install

You need a 64-bit Intel, AMD or ARM machine. 2 GB of memory is enough to stream; allow 3 GB if you want search by description and mood from lyrics.

After installing, **open the address straight away and create the administrator account**. Until you do, anyone who can reach the address could.

### Ubuntu or Debian, with Docker

```bash
curl -fsSL https://raw.githubusercontent.com/ozeppo/StreamGenius/main/scripts/install-docker.sh -o install-docker.sh
```

```bash
sudo bash install-docker.sh
```

It installs Docker if it is missing, asks for your music folder and port, then builds and starts StreamGenius in `/opt/streamgenius`. To skip the questions:

```bash
sudo bash install-docker.sh --music /srv/music --port 8420 --yes
```

Settings and data are kept when you update, see [Updating](#updating).

### Proxmox VE

Run this in the shell of the Proxmox host:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/ozeppo/StreamGenius/main/scripts/proxmox.sh)"
```

A menu asks for the storage and the disk size, or for everything if you choose the advanced settings: processor, memory, network, port and password. It then creates an unprivileged Debian 12 container, runs StreamGenius in it as a system service and shows the address to open. You add music afterwards, in the app.

Uploaded music is kept on the container's disk. To make it 50 GB larger later, with your container's ID in place of 105:

```bash
pct resize 105 rootfs +50G
```

To skip the menus, or to share a folder of the host with the container, download the script and see `bash proxmox.sh --help`.

### Docker Compose by hand

```bash
git clone https://github.com/ozeppo/StreamGenius.git && cd StreamGenius && cp .env.example .env
```

Set `MUSIC_PATH`, `DATA_PATH`, `PUID` and `PGID` in `.env`. The data folder has to exist and belong to that user. Then:

```bash
docker compose up -d --build
```

### Ubuntu or Debian without Docker

`sudo bash scripts/install-native.sh` sets up the same systemd service that the Proxmox container uses. Its settings are in `/etc/streamgenius.env`, its data in `/var/lib/streamgenius`.

## Updating

StreamGenius looks for a newer version on GitHub twice a day. When there is one, administrators see it in the menu and can read what changed and install it under **Server**. The version in use keeps playing while the new one is built, then the server restarts, which takes about a minute. A backup is made first, and if the new version does not start, the one before comes back.

The app gets no extra rights for this. It leaves an empty file in its data folder, and a systemd unit set up by the install script does the update as root, always from the repository chosen at installation. To switch it off on the machine: `sudo systemctl disable --now streamgenius-update.path`.

You can also start it by hand:

```bash
sudo streamgenius-update
```

On a Proxmox host, with your container's ID in place of 105:

```bash
pct exec 105 -- update
```

If you started Docker Compose by hand, there is no update button. Run `git pull && docker compose up -d --build`, or run `scripts/install-docker.sh` for a copy that updates itself.

## Settings

Most settings are in the app, under **Server → Settings**. These are read when the server starts:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8420` | Port to listen on. With Docker, the port on your machine. |
| `HOST` | `0.0.0.0` | Address to listen on. |
| `DATA_DIR` | `./data` | Database, covers, converted copies, uploads, models and backups. |
| `MUSIC_DIR` | none | Music folder suggested during setup. |
| `UPLOAD_DIR` | `DATA_DIR/uploads` | Where uploaded music is saved. |
| `MODEL_DIR` | `DATA_DIR/models` | Where the sound model is saved. |
| `TRUST_PROXY` | `false` | Set to `true` behind a reverse proxy, and only then. |
| `MAX_UPLOAD_MB` | `1024` | Largest file that can be uploaded. |
| `LOG_LEVEL` | `warn` | How much is logged. |

With Docker, `MUSIC_PATH` and `DATA_PATH` in `.env` choose the folders on your machine.

### Listening away from home

Put StreamGenius behind a reverse proxy with HTTPS. Browsers only allow installing the app and saving music offline over HTTPS. With [Caddy](https://caddyserver.com), this is all it takes:

```
music.example.com {
    reverse_proxy localhost:8420
}
```

Set `TRUST_PROXY=true` as well. Without it every listener looks like they are at home, so the lower quality for other networks is never used. With nginx, also raise `client_max_body_size`, or large uploads will be refused.

## Your files and your privacy

- StreamGenius only reads your music folders. Edits to titles and covers are kept in its database, and uploads go to a separate folder.
- Sound analysis and reading lyrics for mood run on your server. Your music is never sent anywhere, and the usage reports of the library that runs the sound model are switched off.
- Two models are downloaded once from Hugging Face: LAION CLAP for sound (200 MB) and a multilingual text model for lyrics (280 MB). Without the first there is no search by description, and AI Shuffle uses the simpler built-in analysis. Without the second, mood comes from sound alone. Each can be turned off in the settings.
- Mood from lyrics is a hint, not a verdict: irony and slang can fool it. It works best when most tracks have lyrics.
- Fetching lyrics (LRCLIB) and identifying untagged files (AcoustID, needs a free key) are off until you turn them on. Lyrics send the artist, title, album and length of every track that has no lyrics of its own; identifying sends a fingerprint of the sound, for new uploads and, when you start it under Server, for tracks already in your library. Your files are never changed.
- Looking for updates asks GitHub about the version you have. GitHub sees your address, nothing about your library. You can turn it off in the settings.

## Backup

The database is backed up to `DATA_DIR/backups` on its own, and you can make or restore a backup under **Server**. Those backups hold accounts, playlists and edits, **not music**. To protect everything, copy the whole data folder and your music folder to another disk.

## Development

Node.js 22.18 or newer and ffmpeg are required.

```bash
npm ci
```

```bash
npm run dev
```

The interface runs on Vite's port and passes requests to the server on 8420. `npm test` runs the server tests, `npm run check` checks types and `npm run build` builds the interface.

| Folder | Contents |
| --- | --- |
| `server/` | Fastify, SQLite through Drizzle, scanning, streaming and analysis. TypeScript, run directly by Node.js. |
| `web/` | Vue 3, Nuxt UI, Vite. |
| `scripts/` | Install scripts. |

Version 2 is a rewrite and does not read version 1 databases. Your music files can be used as they are.

## License

[MIT](LICENSE)
