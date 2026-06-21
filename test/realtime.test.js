const test = require("node:test");
const assert = require("node:assert/strict");
const { io } = require("socket.io-client");

const SERVER_URL = process.env.TEST_SERVER_URL || "http://127.0.0.1:3188";

function connectClient() {
  return io(SERVER_URL, {
    transports: ["websocket"],
    forceNew: true,
    reconnection: false,
  });
}

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${event} acknowledgement timed out`)),
      3000,
    );
    socket.emit(event, payload, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

async function waitUntil(predicate, message) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 4000) {
    const result = predicate();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(message);
}

test("two clients synchronize logs, hand focus, layering, returning cards, and reset", async (t) => {
  const host = connectClient();
  const guest = connectClient();
  t.after(() => {
    host.disconnect();
    guest.disconnect();
  });

  await Promise.all([
    new Promise((resolve) => host.on("connect", resolve)),
    new Promise((resolve) => guest.on("connect", resolve)),
  ]);

  let hostState = null;
  let guestState = null;
  const hostActivities = [];
  let hostHandFocus = null;
  host.on("room-state", (state) => {
    hostState = state;
  });
  guest.on("room-state", (state) => {
    guestState = state;
  });
  host.on("activity", (entry) => {
    hostActivities.push(entry);
  });
  host.on("hand-focus", (focus) => {
    hostHandFocus = focus;
  });

  const hostId = `host-test-${Date.now()}`;
  const guestId = `guest-test-${Date.now()}`;
  const created = await emitAck(host, "create-room", {
    clientId: hostId,
    name: "自动化房主",
  });
  assert.equal(created.ok, true);
  assert.match(created.roomCode, /^\d{6}$/);

  const joined = await emitAck(guest, "join-room", {
    clientId: guestId,
    name: "自动化朋友",
    roomCode: created.roomCode,
  });
  assert.equal(joined.ok, true);

  await waitUntil(
    () => hostState?.players.length === 2 && guestState?.self?.side === "red",
    "players did not synchronize",
  );
  assert.equal(hostState.self.side, "blue");
  assert.equal(hostState.self.isHost, true);
  assert.equal(guestState.self.isHost, false);

  const reset = await emitAck(host, "reset-game", { mapId: "map-7" });
  assert.equal(reset.ok, true);
  await waitUntil(
    () => hostState?.game.mapId === "map-7" && guestState?.game.mapId === "map-7",
    "map reset did not synchronize",
  );
  assert.deepEqual(hostState.game.deckCounts, { blue: 23, red: 23 });
  assert.equal(hostState.game.objects.filter((item) => item.type === "star").length, 14);
  assert.ok(
    hostState.activity.some((entry) => entry.type === "reset"),
    "reset should be recorded in room history",
  );

  const sourceStar = guestState.game.objects.find((item) => item.type === "star");
  const duplicatedStar = await emitAck(guest, "duplicate-star", {
    id: sourceStar.id,
  });
  assert.equal(duplicatedStar.ok, true);
  await waitUntil(
    () =>
      hostState?.game.objects.filter((item) => item.type === "star").length ===
      15,
    "duplicated star did not synchronize",
  );
  const deletedStar = await emitAck(guest, "delete-star", {
    id: duplicatedStar.id,
  });
  assert.equal(deletedStar.ok, true);
  await waitUntil(
    () =>
      hostState?.game.objects.filter((item) => item.type === "star").length ===
      14,
    "deleted star did not synchronize",
  );
  assert.ok(
    hostState.activity.filter((entry) => entry.type === "star").length >= 2,
    "star edits should be recorded in history",
  );

  const drawn = await emitAck(guest, "draw-card");
  assert.equal(drawn.ok, true);
  await waitUntil(
    () =>
      guestState?.game.hand.length === 1 &&
      hostState?.game.handCounts.red === 1,
    "draw did not synchronize",
  );
  assert.equal(hostState.game.hand.length, 0, "host must not receive guest hand faces");
  assert.equal(guestState.game.deckCounts.red, 22);

  const cardId = guestState.game.hand[0].id;
  const played = await emitAck(guest, "play-card", {
    cardId,
    x: 100,
    y: 100,
  });
  assert.equal(played.ok, true);
  const cardObject = await waitUntil(
    () => guestState?.game.objects.find((item) => item.cardId === cardId),
    "played card did not appear on the shared table",
  );
  assert.equal(guestState.game.hand.length, 0);
  assert.equal(cardObject.faceUp, false);
  assert.equal(cardObject.asset, "/assets/cards/card-back.png");
  assert.match(cardObject.frontAsset, /^\/assets\/cards\/red\//);

  const hostCardObject = await waitUntil(
    () => hostState?.game.objects.find((item) => item.id === cardObject.id),
    "face-down card did not synchronize to opponent",
  );
  assert.equal(hostCardObject.faceUp, false);
  assert.equal(hostCardObject.asset, "/assets/cards/card-back.png");
  assert.equal(hostCardObject.cardId, null);
  assert.equal(hostCardObject.frontAsset, null);
  assert.equal(hostCardObject.canViewFront, false);

  const deniedView = await emitAck(host, "view-card", { id: cardObject.id });
  assert.equal(deniedView.ok, false);
  const ownerView = await emitAck(guest, "view-card", { id: cardObject.id });
  assert.equal(ownerView.ok, true);
  assert.match(ownerView.asset, /^\/assets\/cards\/red\//);

  guest.emit("move-object", {
    id: cardObject.id,
    x: 700,
    y: 430,
    bringToFront: true,
  });
  host.emit("request-state");
  await waitUntil(
    () => {
      const object = hostState?.game.objects.find((item) => item.id === cardObject.id);
      return object?.x === 700 && object?.y === 430;
    },
    "object movement did not persist",
  );
  assert.equal(
    hostState.game.objects.find((item) => item.id === cardObject.id).faceUp,
    false,
    "moving a placed card onto the map must not auto-flip it",
  );

  const flipped = await emitAck(host, "flip-card", { id: cardObject.id });
  assert.equal(flipped.ok, true);
  assert.equal(flipped.faceUp, true);
  await waitUntil(
    () =>
      hostState?.game.objects.find((item) => item.id === cardObject.id)?.faceUp ===
        true &&
      guestState?.game.objects.find((item) => item.id === cardObject.id)?.faceUp ===
        true,
    "card flip did not synchronize",
  );
  const publicView = await emitAck(host, "view-card", { id: cardObject.id });
  assert.equal(publicView.ok, true);
  assert.match(publicView.asset, /^\/assets\/cards\/red\//);
  assert.equal(
    hostState.game.objects.find((item) => item.id === cardObject.id).cardId,
    cardId,
  );

  const secondDraw = await emitAck(guest, "draw-card");
  assert.equal(secondDraw.ok, true);
  await waitUntil(
    () => guestState?.game.hand.length === 1,
    "second draw did not synchronize",
  );
  const secondCardId = guestState.game.hand[0].id;
  guest.emit("hand-card-focus", { cardId: secondCardId, active: true });
  await waitUntil(
    () =>
      hostHandFocus?.side === "red" &&
      hostHandFocus?.index === 0 &&
      hostHandFocus?.active === true,
    "opponent hand focus did not synchronize",
  );
  guest.emit("hand-card-focus", { cardId: secondCardId, active: false });
  const playedOnMap = await emitAck(guest, "play-card", {
    cardId: secondCardId,
    x: 700,
    y: 430,
  });
  assert.equal(playedOnMap.ok, true);
  const faceUpCard = await waitUntil(
    () => hostState?.game.objects.find((item) => item.cardId === secondCardId),
    "card placed on map did not appear face-up",
  );
  assert.equal(faceUpCard.faceUp, true);
  assert.match(faceUpCard.asset, /^\/assets\/cards\/red\//);

  guest.emit("move-object", {
    id: cardObject.id,
    x: 910,
    y: 610,
    bringToFront: true,
    finished: true,
  });
  host.emit("request-state");
  const movedCard = await waitUntil(
    () => {
      const object = hostState?.game.objects.find((item) => item.id === cardObject.id);
      return object?.x === 910 && object?.y === 610 ? object : null;
    },
    "face-up card movement did not persist",
  );
  assert.ok(
    movedCard.z > faceUpCard.z,
    "dragged object should be brought above other table objects",
  );
  await waitUntil(
    () => hostActivities.some((entry) => entry.type === "move"),
    "move should emit an activity notification",
  );

  const deniedReturn = await emitAck(host, "return-card", {
    id: cardObject.id,
  });
  assert.equal(deniedReturn.ok, false);
  const returned = await emitAck(guest, "return-card", {
    id: cardObject.id,
  });
  assert.equal(returned.ok, true);
  await waitUntil(
    () =>
      guestState?.game.hand.some((card) => card.id === cardId) &&
      !guestState?.game.objects.some((object) => object.id === cardObject.id),
    "returned card did not go back to its owner's hand",
  );
  assert.ok(
    guestState.activity.some((entry) => entry.type === "return"),
    "returning a card should be recorded in history",
  );

  const secondReset = await emitAck(host, "reset-game", { mapId: "map-8" });
  assert.equal(secondReset.ok, true);
  await waitUntil(
    () => hostState?.game.mapId === "map-8",
    "second reset did not synchronize",
  );
  assert.deepEqual(hostState.game.handCounts, { blue: 0, red: 0 });
  assert.deepEqual(hostState.game.deckCounts, { blue: 23, red: 23 });
  assert.equal(hostState.game.objects.some((item) => item.type === "card"), false);
  assert.equal(hostState.game.objects.filter((item) => item.type === "star").length, 14);
});
