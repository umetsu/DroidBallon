import test from 'node:test';
import assert from 'node:assert/strict';
import { Droid } from '../js/Droid.js';
import { EnemyDroid } from '../js/EnemyDroid.js';
import { Coin, Diamond } from '../js/Item.js';
import { GameScene } from '../js/GameScene.js';
import { Settings } from '../js/Settings.js';
import { World } from '../js/World.js';

function context() {
  return {
    settings: { load() {}, addScore(score) { this.scores.push(score); }, scores: [], save() { this.saves++; }, saves: 0 },
    input: { held: false, clear() { this.held = false; } },
    showTitle() { this.titles++; }, titles: 0,
  };
}

test('ascent is capped before gravity; a destroyed Droid falls faster', () => {
  const player = new Droid(12, 500);
  for (let i = 0; i < 100; i++) player.update(true, i);
  assert.ok(Math.abs(player.vy - (-5 + 0.14)) < 1e-12);
  player.life = 0;
  player.vy = 0;
  player.update(true, 100);
  assert.ok(Math.abs(player.vy - 0.34) < 1e-12);
});

test('the Droid bounces at the top and moves back into the playfield', () => {
  for (const startY of [1, 0.5]) {
    const world = new World();
    const { player } = world;
    player.y = startY;
    player.vy = -1 - Droid.GRAVITY;

    world.update(false, 1);
    assert.equal(player.y, 0);
    assert.equal(player.vy, 1);
    assert.equal(world.isGameOver, false);

    world.update(true, 2);
    assert.ok(player.y > 0);
    assert.ok(player.vy > 0);
  }
});

test('an enemy hit protects the player for 31 updates', () => {
  const player = new Droid();
  player.hitEnemy();
  player.hitEnemy();
  assert.equal(player.life, 1);
  for (let i = 0; i < 30; i++) player.update(false, i);
  player.hitEnemy();
  assert.equal(player.life, 1);
  player.update(false, 31);
  player.hitEnemy();
  assert.equal(player.life, 0);
  player.hitEnemy();
  assert.equal(player.life, 0);
});

test('World spawns enemies every 25 ticks and items every 40 ticks', () => {
  const world = new World();
  // Keep the player away from spawned objects and the game-over boundaries.
  for (let i = 1; i <= 40; i++) {
    world.player.y = 120;
    world.player.vy = 0;
    world.update(false, i);
    if (i === 24) assert.equal(world.enemies.length, 0);
    if (i === 25) assert.equal(world.enemies.length, 1);
    if (i === 39) assert.equal(world.items.length, 0);
  }
  assert.equal(world.items.length, 1);
  assert.equal(world.enemies[0].x, 352 - 16 * 5);
  assert.equal(world.items[0].x, 346);
});

test('collisions collect adjacent coins and diamonds without skipping entries', () => {
  const world = new World();
  world.items.push(new Coin(16, 120), new Diamond(16, 120));
  world.enemies.push(new EnemyDroid(17, 120), new EnemyDroid(17, 120));
  world.update(false, 1);
  assert.equal(world.player.life, 1);
  assert.equal(world.enemies.length, 0);
  assert.equal(world.effects.length, 2);
  assert.equal(world.items.length, 0);
  assert.equal(world.score, 1100);
  assert.deepEqual(world.labels.map(label => label.point), [100, 1000]);
  for (let i = 0; i < 31; i++) world.update(false, i + 2);
  assert.equal(world.labels.length, 0);
  assert.equal(world.effects.length, 0);
});

test('a dead player cannot collect items; offscreen objects are removed', () => {
  const world = new World();
  world.player.life = 0;
  world.items.push(new Coin(16, 120), new Coin(-17, 0));
  world.enemies.push(new EnemyDroid(-33, 0));
  world.update(false, 1);
  assert.equal(world.score, 0);
  assert.equal(world.items.length, 1);
  assert.equal(world.enemies.length, 0);
});

test('Ready lasts 62 ticks; game over saves once and waits 15 ticks before returning', () => {
  const game = context();
  const scene = new GameScene(game);
  for (let i = 1; i <= 61; i++) scene.update(i);
  assert.equal(scene.state, 'ready');
  assert.equal(scene.world.player.y, 120);
  scene.update(62);
  assert.equal(scene.state, 'playing');
  assert.equal(scene.world.runningTicks, 0);
  scene.world.score = 1500;
  scene.world.player.y = 361;
  game.input.held = true;
  scene.update(63);
  assert.equal(scene.state, 'over');
  assert.equal(game.input.held, false);
  assert.deepEqual(game.settings.scores, [1500]);
  scene.activate();
  assert.equal(game.titles, 0);
  for (let i = 0; i < 15; i++) scene.update(64 + i);
  scene.activate();
  assert.equal(game.titles, 1);
  assert.equal(game.settings.saves, 1);
});

function storage(scores = []) {
  const entries = new Map();
  if (scores.length) entries.set('highScores', JSON.stringify({ highScores: scores }));
  return {
    get length() { return entries.size; },
    key: i => [...entries.keys()][i] ?? null,
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
}

test('Settings reads the legacy format, sorts valid numbers, and keeps the top 10', async () => {
  globalThis.localStorage = storage([100, '500', -1, null, 300, 200]);
  const settings = new Settings();
  settings.load();
  assert.deepEqual(settings.highScores, [300, 200, 100]);
  for (let i = 1; i <= 12; i++) settings.addScore(i * 1000);
  await settings.save();
  const saved = JSON.parse(localStorage.getItem('highScores'));
  assert.equal(saved.highScores.length, 10);
  assert.equal(saved.highScores[0], 12000);
  assert.equal(saved.highScores[9], 3000);
  delete globalThis.localStorage;
});

test('Settings tolerates broken data and blocked storage', async () => {
  for (const value of ['{', 'null', '{}', '{"highScores":[]}', '{"highScores":["bad",-1]}']) {
    globalThis.localStorage = { getItem: () => value };
    const settings = new Settings();
    settings.load();
    assert.equal(settings.highScores.length, 10);
    assert.equal(settings.highScores[0], 1000);
  }
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, get() { throw new Error('blocked'); },
  });
  const settings = new Settings();
  assert.doesNotThrow(() => settings.load());
  settings.addScore(2000);
  await assert.doesNotReject(() => settings.save());
  assert.equal(settings.highScores[0], 2000);
  delete globalThis.localStorage;
});

test('Settings keeps unsaved scores across refreshes until a successful save', async () => {
  globalThis.localStorage = storage([1000]);
  const write = localStorage.setItem;
  localStorage.setItem = () => { throw new DOMException('Storage full', 'QuotaExceededError'); };
  try {
    const settings = new Settings();
    settings.load();
    settings.addScore(2300);
    await settings.save();
    settings.load();
    assert.deepEqual(settings.highScores, [2300, 1000]);

    settings.addScore(1700);
    await settings.save();
    write('highScores', '{"highScores":[2500,1000]}');
    settings.load();
    assert.deepEqual(settings.highScores, [2500, 2300, 1700, 1000]);

    localStorage.setItem = write;
    await settings.save();
    settings.load();
    assert.deepEqual(settings.highScores, [2500, 2300, 1700, 1000]);
    assert.deepEqual(JSON.parse(localStorage.getItem('highScores')).highScores, settings.highScores);
  } finally {
    delete globalThis.localStorage;
  }
});

test('Game over preserves a newer score saved by another tab', async () => {
  globalThis.localStorage = storage();
  try {
    const finish = (settings, score) => {
      let saving;
      const save = settings.save.bind(settings);
      settings.save = () => saving = save();
      const scene = new GameScene({ ...context(), settings });
      scene.state = 'playing';
      scene.world.score = score;
      scene.world.player.y = 361;
      scene.update(1);
      return saving;
    };
    const first = new Settings();
    const second = new Settings();
    first.load();
    second.load();
    await finish(first, 2300);
    await finish(second, 1700);
    const reopened = new Settings();
    reopened.load();
    assert.deepEqual(reopened.highScores.slice(0, 2), [2300, 1700]);
  } finally {
    delete globalThis.localStorage;
  }
});

function queuedSaves(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const requests = [];
  const locks = {
    request(name, callback) {
      return new Promise(resolve => requests.push({ name, run: () => resolve(callback()) }));
    },
  };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks } });
  globalThis.localStorage = storage();
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
    delete globalThis.localStorage;
  });
  return requests;
}

test('Concurrent saves update the ranking under the same exclusive lock', async t => {
  const requests = queuedSaves(t);
  const first = new Settings();
  const second = new Settings();
  first.addScore(2300);
  second.addScore(1700);
  const saving = Promise.all([first.save(), second.save()]);
  assert.equal(localStorage.getItem('highScores'), null);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].name, requests[1].name);
  for (const request of requests) request.run();
  await saving;
  assert.deepEqual(JSON.parse(localStorage.getItem('highScores')).highScores.slice(0, 2), [2300, 1700]);
  assert.equal(localStorage.length, 1);
});

test('Closing a tab before its lock runs leaves a recoverable score', async t => {
  const requests = queuedSaves(t);
  const closing = new Settings();
  closing.addScore(2300);
  void closing.save();
  assert.equal(requests.length, 1);
  requests.shift();

  const reopened = new Settings();
  reopened.load();
  assert.equal(reopened.highScores[0], 2300);
  reopened.addScore(1700);
  const saving = reopened.save();
  requests.shift().run();
  await saving;
  assert.equal(localStorage.length, 1);
  reopened.load();
  assert.deepEqual(reopened.highScores.slice(0, 3), [2300, 1700, 1000]);
});

test('Interrupted cleanup never replays a score or drops a separate tied play', async t => {
  const requests = queuedSaves(t);
  const remove = localStorage.removeItem;
  localStorage.removeItem = () => { throw new Error('cleanup interrupted'); };
  const play = async () => {
    const settings = new Settings();
    settings.addScore(2300);
    const saving = settings.save();
    requests.shift().run();
    await saving;
  };

  await play();
  assert.equal(localStorage.length, 2);
  const reopened = new Settings();
  reopened.load();
  assert.deepEqual(reopened.highScores.slice(0, 2), [2300, 1000]);

  await play();
  assert.equal(localStorage.length, 3);
  reopened.load();
  assert.deepEqual(reopened.highScores.slice(0, 3), [2300, 2300, 1000]);

  localStorage.removeItem = remove;
  const retry = reopened.save();
  requests.shift().run();
  await retry;
  assert.equal(localStorage.length, 1);
  reopened.load();
  assert.deepEqual(reopened.highScores.slice(0, 3), [2300, 2300, 1000]);
});

test('A temporary entry cannot exhaust space needed by a later high score', async t => {
  const requests = queuedSaves(t);
  const write = localStorage.setItem;
  const quota = 130;
  localStorage.setItem = (key, value) => {
    let size = key.length + value.length;
    for (let i = 0; i < localStorage.length; i++) {
      const other = localStorage.key(i);
      if (other !== key) size += other.length + localStorage.getItem(other).length;
    }
    if (size > quota) throw new DOMException('Storage full', 'QuotaExceededError');
    write(key, value);
  };
  localStorage.setItem('highScores', '{"highScores":[1000]}');
  const settings = new Settings();
  settings.load();
  for (const score of [2300, 2700]) {
    settings.addScore(score);
    const saving = settings.save();
    requests.shift().run();
    await saving;
  }
  const reopened = new Settings();
  reopened.load();
  assert.deepEqual(reopened.highScores, [2700, 2300, 1000]);
  assert.equal(localStorage.length, 1);
});

test('A failed compact write restores staged scores for the next load', async t => {
  const requests = queuedSaves(t);
  const write = localStorage.setItem;
  localStorage.setItem = (key, value) => {
    if (key === 'highScores') throw new DOMException('Storage full', 'QuotaExceededError');
    write(key, value);
  };
  const settings = new Settings();
  settings.addScore(2300);
  const saving = settings.save();
  requests.shift().run();
  await saving;
  const reopened = new Settings();
  reopened.load();
  assert.deepEqual(reopened.highScores.slice(0, 2), [2300, 1000]);
});
