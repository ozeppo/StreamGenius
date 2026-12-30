import { sql } from 'drizzle-orm'
import { blob, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

const id = () => integer('id').primaryKey({ autoIncrement: true })
const time = (name: string) => integer(name).notNull().default(sql`(unixepoch() * 1000)`)
const flag = (name: string, on = false) => integer(name, { mode: 'boolean' }).notNull().default(on)

export const users = sqliteTable('users', {
  id: id(),
  username: text('username').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash'),
  role: text('role', { enum: ['admin', 'listener'] }).notNull().default('listener'),
  canAdd: flag('can_add'),
  canEdit: flag('can_edit'),
  canDownload: flag('can_download', true),
  disabled: flag('disabled'),
  mustChangePassword: flag('must_change_password'),
  crossfade: integer('crossfade').notNull().default(0),
  autoplay: flag('autoplay', true),
  createdAt: time('created_at'),
  lastActiveAt: integer('last_active_at'),
})

export const sessions = sqliteTable('sessions', {
  id: id(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  userAgent: text('user_agent').notNull().default(''),
  createdAt: time('created_at'),
  lastSeenAt: time('last_seen_at'),
  expiresAt: integer('expires_at').notNull(),
}, (t) => [index('sessions_user').on(t.userId)])

export const invites = sqliteTable('invites', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind', { enum: ['join', 'reset'] }).notNull(),
  expiresAt: integer('expires_at').notNull(),
})

export const settings = sqliteTable('settings', { key: text('key').primaryKey(), value: text('value').notNull() })

export const folders = sqliteTable('folders', { id: id(), path: text('path').notNull().unique(), createdAt: time('created_at') })

export const artists = sqliteTable('artists', {
  id: id(),
  name: text('name').notNull(),
  key: text('key').notNull().unique(),
  image: text('image'),
})

export const albums = sqliteTable('albums', {
  id: id(),
  title: text('title').notNull(),
  key: text('key').notNull(),
  artistId: integer('artist_id').notNull().references(() => artists.id),
  year: integer('year'),
  cover: text('cover'),
  createdAt: time('created_at'),
}, (t) => [uniqueIndex('albums_artist_key').on(t.artistId, t.key)])

export const tracks = sqliteTable('tracks', {
  id: id(),
  path: text('path').notNull().unique(),
  folderId: integer('folder_id').references(() => folders.id, { onDelete: 'cascade' }),
  size: integer('size').notNull(),
  mtime: integer('mtime').notNull(),
  title: text('title').notNull(),
  artistId: integer('artist_id').notNull().references(() => artists.id),
  albumId: integer('album_id').references(() => albums.id),
  trackNo: integer('track_no'),
  discNo: integer('disc_no'),
  genre: text('genre'),
  year: integer('year'),
  duration: real('duration').notNull().default(0),
  codec: text('codec').notNull().default(''),
  bitrate: integer('bitrate'),
  sampleRate: integer('sample_rate'),
  lossless: flag('lossless'),
  // Set when a person edited the details: a rescan then leaves them alone.
  edited: flag('edited'),
  // No usable tags and nobody filled them in yet.
  needsInfo: flag('needs_info'),
  loudness: real('loudness'),
  bpm: real('bpm'),
  energy: real('energy'),
  peaks: text('peaks'),
  features: blob('features', { mode: 'buffer' }),
  analysis: text('analysis', { enum: ['pending', 'done', 'failed'] }).notNull().default('pending'),
  addedAt: time('added_at'),
}, (t) => [index('tracks_album').on(t.albumId), index('tracks_artist').on(t.artistId), index('tracks_added').on(t.addedAt), index('tracks_analysis').on(t.analysis)])

export const embeddings = sqliteTable('embeddings', {
  trackId: integer('track_id').primaryKey().references(() => tracks.id, { onDelete: 'cascade' }),
  model: text('model').notNull(),
  vector: blob('vector', { mode: 'buffer' }).notNull(),
})

/** What AcoustID said about a track without tags, kept until a person confirms it. */
export const matches = sqliteTable('matches', {
  trackId: integer('track_id').primaryKey().references(() => tracks.id, { onDelete: 'cascade' }),
  status: text('status', { enum: ['review', 'none', 'failed'] }).notNull(),
  title: text('title'),
  artist: text('artist'),
  album: text('album'),
  cover: text('cover'),
})

/** The mood of a track's lyrics. No scores means that no usable lyrics were found when last checked. */
export const lyricMoods = sqliteTable('lyric_moods', {
  trackId: integer('track_id').primaryKey().references(() => tracks.id, { onDelete: 'cascade' }),
  model: text('model').notNull(),
  scores: text('scores', { mode: 'json' }).$type<number[]>(),
  checkedAt: time('checked_at'),
})

export const lyrics = sqliteTable('lyrics', {
  trackId: integer('track_id').primaryKey().references(() => tracks.id, { onDelete: 'cascade' }),
  synced: text('synced'),
  plain: text('plain'),
  source: text('source').notNull(),
  fetchedAt: time('fetched_at'),
})

export const playlists = sqliteTable('playlists', {
  id: id(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  createdAt: time('created_at'),
  updatedAt: time('updated_at'),
}, (t) => [index('playlists_user').on(t.userId)])

export const playlistTracks = sqliteTable('playlist_tracks', {
  id: id(),
  playlistId: integer('playlist_id').notNull().references(() => playlists.id, { onDelete: 'cascade' }),
  trackId: integer('track_id').notNull().references(() => tracks.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
}, (t) => [index('playlist_tracks_order').on(t.playlistId, t.position)])

export const likes = sqliteTable('likes', {
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  trackId: integer('track_id').notNull().references(() => tracks.id, { onDelete: 'cascade' }),
  createdAt: time('created_at'),
}, (t) => [primaryKey({ columns: [t.userId, t.trackId] })])

export const plays = sqliteTable('plays', {
  id: id(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  trackId: integer('track_id').notNull().references(() => tracks.id, { onDelete: 'cascade' }),
  playedAt: time('played_at'),
}, (t) => [index('plays_user').on(t.userId, t.playedAt)])

export const uploads = sqliteTable('uploads', {
  id: id(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  filename: text('filename').notNull(),
  path: text('path').notNull(),
  // identified: ready to save. review: a guess to confirm. unknown: needs details.
  status: text('status', { enum: ['scanning', 'identified', 'review', 'unknown', 'failed'] }).notNull().default('scanning'),
  title: text('title'),
  artist: text('artist'),
  album: text('album'),
  cover: text('cover'),
  edited: flag('edited'),
  createdAt: time('created_at'),
})
