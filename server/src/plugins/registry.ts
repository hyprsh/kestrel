import { jellyfin } from './adapters/jellyfin.ts'
import { newznab } from './adapters/newznab.ts'
import { plex } from './adapters/plex.ts'
import { sabnzbd } from './adapters/sabnzbd.ts'
import { silo } from './adapters/silo.ts'
import type { DownloadClient } from './download-client.ts'
import type { Indexer } from './indexer.ts'
import type { MediaServer } from './media-server.ts'
import { createRegistry, type Plugin } from './plugin.ts'

export type Registry = ReturnType<typeof createRegistry<Plugin>>

/** Every compiled-in adapter. Adding one takes one line here. */
export const builtins = (): Registry => createRegistry<Plugin>([sabnzbd, newznab, jellyfin, plex, silo])

export const isIndexer = (plugin: Plugin): plugin is Indexer => plugin.manifest.contract === 'indexer.v1'
export const isDownloadClient = (plugin: Plugin): plugin is DownloadClient => plugin.manifest.contract === 'download_client.v1'
export const isMediaServer = (plugin: Plugin): plugin is MediaServer => plugin.manifest.contract === 'media_server.v1'
