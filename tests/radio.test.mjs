import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { setImmediate as tick } from "node:timers/promises";
import { FlightRadio } from "../src/FlightAudio.ts";
import { builtIn, flightPlaylist, localTracks } from "../src/flightPlaylist.ts";

function replace(t, key, value) {
  const before = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {
    value,
    configurable: true,
    writable: true,
  });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, key, before);
    else delete globalThis[key];
  });
}

test("built-in original playlist maps to bundled local m4a files and degrades safely on missing Audio or autoplay block", async (t) => {
  const request = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("", { status: 404 }),
  );
  const radio = new FlightRadio(() => {});
  t.after(() => radio.stop());
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(
    builtIn.map((row) => row.title),
    [
      "My Blue Sky Home",
      "Times Are Changing",
      "Answer In The Question",
      "Hortus Regis Alti",
      "Everflow",
    ],
  );
  assert.ok(
    builtIn.every(
      (row) => row.src.startsWith("/music/") && row.src.endsWith(".m4a"),
    ),
  );
  for (const row of builtIn) {
    assert.ok(
      existsSync("public" + row.src),
      `missing bundled track: public${row.src}`,
    );
  }
  replace(t, "Audio", undefined);
  radio.play();
  await tick();
  assert.equal(request.mock.calls[0].arguments[0], "/music/playlist.json");
  assert.equal(radio.state.playing, false);
  assert.match(radio.state.error, /无法播放/);
  radio.play(-1);
  assert.equal(radio.state.track, builtIn.length - 1);
  globalThis.Audio = class {
    constructor(src) {
      this.src = src;
    }
    async play() {
      throw new DOMException("denied", "NotAllowedError");
    }
    pause() {}
    removeAttribute() {}
    load() {}
  };
  radio.toggle();
  await tick();
  assert.match(radio.state.error, /点播放/);
  radio.stop();
  assert.equal(radio.state.error, "");
});

test("base-relative local music rejects external and traversing paths and invalid manifests", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json([
      { file: "../bad.ogg", title: "a" },
      { file: "https://example.org/a.mp3", title: "b" },
      { file: "unknown.html", title: "c" },
      { file: "Clip 01.ogg", title: "Good", artist: "Station" },
      { file: "Clip 01.ogg", title: "Duplicate" },
    ]),
  );
  assert.deepEqual(await localTracks("/site/"), [
    { src: "/site/music/Clip%2001.ogg", title: "Good", artist: "Station" },
  ]);
  assert.equal(request.mock.calls[0].arguments[0], "/site/music/playlist.json");
  request.mock.mockImplementation(async () => new Response("<html>"));
  assert.deepEqual(await localTracks("/site/"), []);
  request.mock.mockImplementation(async () => {
    throw Error();
  });
  assert.deepEqual(await localTracks("/site/"), []);
});

test("built-in and custom audio playback, auto-advance, volume, fallback and stale unlock cleanup", async (t) => {
  const players = [];
  replace(
    t,
    "Audio",
    class {
      constructor(src) {
        this.src = src;
        this.paused = true;
        players.push(this);
      }
      async play() {
        this.paused = false;
        this.onplay?.();
      }
      pause() {
        this.paused = true;
        this.onpause?.();
      }
      removeAttribute() {
        this.src = null;
      }
      load() {}
    },
  );
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json([]),
  );
  const radio = new FlightRadio(() => {});
  t.after(() => radio.stop());
  radio.play(0);
  await tick();
  assert.equal(radio.state.playing, true);
  assert.equal(players.at(-1).src, "/music/my-blue-sky-home.m4a");
  radio.setVolume(0.6);
  assert.equal(players.at(-1).volume, 0.6);
  players.at(-1).onended();
  await tick();
  assert.equal(radio.state.track, 1);
  assert.equal(players.at(-1).src, "/music/times-are-changing.m4a");
  radio.toggle();
  assert.equal(players.at(-1).paused, true);
  assert.equal(radio.state.playing, false);
  radio.toggle();
  await tick();
  assert.equal(players.at(-1).paused, false);
  assert.equal(radio.state.playing, true);
  radio.stop();
  assert.equal(players.at(-1).src, null);
  assert.equal(flightPlaylist, builtIn);

  // Custom playlist override and fallback to builtIn on error
  request.mock.mockImplementation(async () =>
    Response.json([{ title: "Hosted", file: "sample.ogg" }]),
  );
  radio.play();
  await tick();
  assert.equal(flightPlaylist[0].title, "Hosted");
  assert.equal(players.at(-1).src, "/music/sample.ogg");
  players.at(-1).onerror(new Error("decode"));
  await tick();
  assert.equal(flightPlaylist, builtIn);
  assert.equal(players.at(-1).src, "/music/my-blue-sky-home.m4a");
  radio.stop();

  // Stale unlock probe must not swap playlist after stop()
  let finish;
  request.mock.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  radio.play();
  radio.stop();
  finish(Response.json([{ title: "Stale", file: "old.ogg" }]));
  await tick();
  assert.equal(flightPlaylist, builtIn);
});
