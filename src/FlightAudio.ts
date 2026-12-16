import { useEffect, useState } from "react";
import {
  builtIn,
  flightPlaylist,
  localTracks,
  selectPlaylist,
} from "./flightPlaylist.ts";

type State = { track: number; playing: boolean; level: number; error: string };

export class FlightRadio {
  state: State = { track: 0, playing: false, level: 0.25, error: "" };
  private audio?: HTMLAudioElement;
  private probe?: AbortController;
  private generation = 0;
  private wanted = false;
  private notify: (value: State) => void;

  constructor(notify: (value: State) => void) {
    this.notify = notify;
  }

  private update(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    this.notify(this.state);
  }

  private release() {
    ++this.generation;
    if (this.audio) {
      this.audio.onplay =
        this.audio.onpause =
        this.audio.onended =
        this.audio.onerror =
          null;
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
      this.audio = undefined;
    }
  }

  private probePlaylist() {
    const probe = (this.probe = new AbortController());
    void localTracks(
      undefined,
      AbortSignal.any([probe.signal, AbortSignal.timeout(5000)]),
    ).then((tracks) => {
      if (probe.signal.aborted || !tracks.length) return;
      this.release();
      selectPlaylist(tracks);
      this.update({ track: 0, error: "", playing: false });
      if (this.wanted) this.play(0);
    });
  }

  play = (next = this.state.track) => {
    if (!this.probe) this.probePlaylist();
    if (typeof document !== "undefined" && document.hidden) return;
    const track = (next + flightPlaylist.length) % flightPlaylist.length;
    if (track !== this.state.track) this.release();
    this.wanted = true;
    const token = ++this.generation;
    this.update({ track, error: "" });

    const failed = (err: unknown) => {
      if (token !== this.generation) return;
      this.release();
      if (
        flightPlaylist !== builtIn &&
        (err as Error)?.name !== "NotAllowedError"
      ) {
        selectPlaylist(builtIn);
        this.play(0);
        return;
      }
      this.update({
        playing: false,
        error:
          (err as Error)?.name === "NotAllowedError"
            ? "点播放开启音乐。"
            : "音频暂时无法播放，请切换下一首。",
      });
    };

    const ready = () => {
      if (token === this.generation) this.update({ playing: true });
    };

    try {
      if (typeof Audio === "undefined") {
        failed(null);
        return;
      }
      if (!this.audio) {
        this.audio = new Audio(flightPlaylist[track].src);
        this.audio.preload = "none";
        this.audio.volume = this.state.level;
      }
      this.audio.onplay = ready;
      this.audio.onpause = () => {
        if (token === this.generation) this.update({ playing: false });
      };
      this.audio.onended = () => {
        this.release();
        this.play(track + 1);
      };
      this.audio.onerror = failed;
      void this.audio.play().then(ready).catch(failed);
    } catch (error) {
      failed(error);
    }
  };

  pause = () => {
    this.wanted = false;
    ++this.generation;
    this.audio?.pause();
    this.update({ playing: false });
  };

  toggle = () => {
    if (this.state.playing) this.pause();
    else this.play();
  };

  setVolume = (value: number) => {
    const level = Math.min(1, Math.max(0, value));
    if (this.audio) this.audio.volume = level;
    this.update({ level });
  };

  stop = () => {
    this.wanted = false;
    this.probe?.abort();
    this.probe = undefined;
    this.release();
    selectPlaylist(builtIn);
    this.update({ track: 0, playing: false, error: "" });
  };
}

export function useFlightAudio() {
  const [state, setState] = useState<State>({
    track: 0,
    playing: false,
    level: 0.25,
    error: "",
  });
  const [radio] = useState(() => new FlightRadio(setState));
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) radio.pause();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      radio.stop();
    };
  }, [radio]);
  return {
    ...state,
    play: radio.play,
    stop: radio.stop,
    toggle: radio.toggle,
    setVolume: radio.setVolume,
  };
}

export type FlightAudio = ReturnType<typeof useFlightAudio>;
