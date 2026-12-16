export type Track = { title: string; artist: string; src: string };

const defaultBase = import.meta.env?.BASE_URL ?? "/";

// Built-in playlist. Files are requested lazily only after unlock.
export const builtIn: Track[] = [
  {
    title: "My Blue Sky Home",
    artist: "Purple Magic",
    src: defaultBase + "music/my-blue-sky-home.m4a",
  },
  {
    title: "Times Are Changing",
    artist: "Purple Magic",
    src: defaultBase + "music/times-are-changing.m4a",
  },
  {
    title: "Answer In The Question",
    artist: "Purple Magic",
    src: defaultBase + "music/answer-in-the-question.m4a",
  },
  {
    title: "Hortus Regis Alti",
    artist: "",
    src: defaultBase + "music/hortus-regis-alti.m4a",
  },
  {
    title: "Everflow",
    artist: "",
    src: defaultBase + "music/everflow.m4a",
  },
];

// Live binding shared with FlightDeck. Only the audio controller swaps playlists.
export let flightPlaylist: Track[] = builtIn;

export function selectPlaylist(tracks: Track[]) {
  flightPlaylist = tracks;
}

export async function localTracks(
  base = import.meta.env?.BASE_URL ?? "/",
  signal?: AbortSignal,
) {
  try {
    const url = base + "music/";
    const response = await fetch(url + "playlist.json", {
      signal,
      redirect: "error",
    });
    if (!response.ok) return [];
    const list: unknown = await response.json();
    if (!Array.isArray(list) || list.length > 100) return [];
    const tracks: Track[] = [];
    const seen = new Set<string>();
    for (const entry of list) {
      if (
        !entry ||
        typeof entry.title !== "string" ||
        !entry.title.trim() ||
        typeof entry.file !== "string" ||
        !/^[\p{L}\p{N}_ .()-]{1,140}\.(m4a|mp3|ogg)$/iu.test(entry.file) ||
        seen.has(entry.file)
      )
        continue;
      seen.add(entry.file);
      tracks.push({
        title: entry.title.trim().slice(0, 90),
        artist:
          typeof entry.artist === "string" ? entry.artist.slice(0, 90) : "",
        src: url + encodeURIComponent(entry.file),
      });
    }
    return tracks;
  } catch {
    return [];
  }
}
