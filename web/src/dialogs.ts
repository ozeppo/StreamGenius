import { reactive } from 'vue'
import type { Track } from './api'
/** What the two dialogs shared by every page are about; null means closed. */
export const dialogs = reactive({ edit: null as Track | null, newPlaylist: null as number[] | null, edited: 0 })
