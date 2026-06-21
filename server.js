const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const CONFIG_PATH =
  process.env.GAME_CONFIG_PATH || path.join(__dirname, "game-config.json");
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));

const PORT = Number(process.env.PORT || 3188);
const CARD_BACK_ASSET = "/assets/cards/card-back.png";
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, credentials: true },
});

app.disable("x-powered-by");
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
app.get("/api/config", (_request, response) => response.json(config));
app.get("/health", (_request, response) =>
  response.json({ ok: true, rooms: rooms.size }),
);

const rooms = new Map();
const socketMembership = new Map();
let objectSequence = 1;
let activitySequence = 1;

const cards = {
  blue: Array.from({ length: 27 }, (_, index) => ({
    id: `blue-${String(index + 1).padStart(2, "0")}`,
    side: "blue",
    asset: `/assets/cards/blue/card-blue-${String(index + 1).padStart(2, "0")}.png`,
  })),
  red: Array.from({ length: 27 }, (_, index) => ({
    id: `red-${String(index + 1).padStart(2, "0")}`,
    side: "red",
    asset: `/assets/cards/red/card-red-${String(index + 1).padStart(2, "0")}.png`,
  })),
};
const cardById = new Map(
  [...cards.blue, ...cards.red].map((card) => [card.id, card]),
);

function shuffle(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = crypto.randomInt(index + 1);
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function createRoomCode() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const code = String(crypto.randomInt(100000, 1000000));
    if (!rooms.has(code)) return code;
  }
  throw new Error("暂时无法创建房间号");
}

function cleanName(value) {
  const name = String(value || "").trim().slice(0, 16);
  return name || "玩家";
}

function createRoom(clientId, name, socketId) {
  const code = createRoomCode();
  const room = {
    code,
    hostId: clientId,
    createdAt: Date.now(),
    lastActiveAt: Date.now(),
    players: new Map(),
    activity: [],
    game: {
      mapId: null,
      decks: { blue: [], red: [] },
      removedCards: { blue: [], red: [] },
      hands: { blue: [], red: [] },
      objects: [],
      topZ: 100,
      revision: 0,
    },
  };
  room.players.set(clientId, {
    id: clientId,
    name: cleanName(name),
    side: "blue",
    socketId,
    connected: true,
  });
  rooms.set(code, room);
  return room;
}

function chooseSide(room) {
  const occupied = new Set(
    [...room.players.values()].map((player) => player.side).filter(Boolean),
  );
  if (!occupied.has("red")) return "red";
  if (!occupied.has("blue")) return "blue";
  return null;
}

function sideLabel(side) {
  if (side === "blue") return "蓝方";
  if (side === "red") return "红方";
  return "观战";
}

function objectLabel(object) {
  return object.type === "star" ? "星星标记" : `${sideLabel(object.side)}卡牌`;
}

function appendActivity(room, player, message, type = "action") {
  const entry = {
    id: `activity-${Date.now()}-${activitySequence++}`,
    timestamp: Date.now(),
    playerId: player?.id || null,
    playerName: player?.name || "系统",
    type,
    message,
  };
  room.activity.push(entry);
  if (room.activity.length > 300) room.activity.splice(0, room.activity.length - 300);
  room.lastActiveAt = Date.now();
  io.to(room.code).emit("activity", entry);
  return entry;
}

function cardView(cardId) {
  return cardById.get(cardId) || null;
}

function isCardCenterOnMap(x, y) {
  const rect = config.mapRect;
  const size = config.objectSizes.card;
  const centerX = x + size.width / 2;
  const centerY = y + size.height / 2;
  return (
    centerX >= rect.x &&
    centerX <= rect.x + rect.width &&
    centerY >= rect.y &&
    centerY <= rect.y + rect.height
  );
}

function objectView(object, viewerSide) {
  if (object.type !== "card") return object;
  const canViewFront = object.faceUp || viewerSide === object.side;
  return {
    id: object.id,
    type: object.type,
    side: object.side,
    x: object.x,
    y: object.y,
    z: object.z,
    faceUp: object.faceUp,
    asset: object.faceUp ? object.frontAsset : CARD_BACK_ASSET,
    frontAsset: canViewFront ? object.frontAsset : null,
    cardId: canViewFront ? object.cardId : null,
    canViewFront,
  };
}

function mapById(mapId) {
  return config.maps.find((map) => map.id === mapId);
}

function createStarObjects(mapId) {
  const map = mapById(mapId);
  if (!map) return [];
  const rect = config.mapRect;
  const size = config.objectSizes.star;
  return map.stars.map(([normalizedX, normalizedY], index) => ({
    id: `star-${Date.now()}-${index}-${objectSequence++}`,
    type: "star",
    asset: "/assets/marker/star.png",
    x: Math.round(rect.x + normalizedX * rect.width - size.width / 2),
    y: Math.round(rect.y + normalizedY * rect.height - size.height / 2),
    z: 20 + index,
  }));
}

function createStarObject(x, y, z) {
  const size = config.objectSizes.star;
  return {
    id: `star-${Date.now()}-${objectSequence++}`,
    type: "star",
    asset: "/assets/marker/star.png",
    x: Math.max(0, Math.min(config.world.width - size.width, x)),
    y: Math.max(0, Math.min(config.world.height - size.height, y)),
    z,
  };
}

function resetGame(room, mapId) {
  const shuffledBlue = shuffle(cards.blue.map((card) => card.id));
  const shuffledRed = shuffle(cards.red.map((card) => card.id));
  room.game = {
    mapId,
    decks: {
      blue: shuffledBlue.slice(4),
      red: shuffledRed.slice(4),
    },
    removedCards: {
      blue: shuffledBlue.slice(0, 4),
      red: shuffledRed.slice(0, 4),
    },
    hands: { blue: [], red: [] },
    objects: createStarObjects(mapId),
    topZ: 100,
    revision: room.game.revision + 1,
  };
  room.lastActiveAt = Date.now();
}

function roomState(room, clientId) {
  const player = room.players.get(clientId);
  const side = player?.side || null;
  const hand = side
    ? room.game.hands[side].map(cardView).filter(Boolean)
    : [];
  return {
    roomCode: room.code,
    hostId: room.hostId,
    players: [...room.players.values()].map(({ socketId, ...entry }) => entry),
    self: player
      ? {
          id: player.id,
          name: player.name,
          side: player.side,
          isHost: player.id === room.hostId,
        }
      : null,
    activity: room.activity,
    game: {
      mapId: room.game.mapId,
      revision: room.game.revision,
      deckCounts: {
        blue: room.game.decks.blue.length,
        red: room.game.decks.red.length,
      },
      hand,
      handCounts: {
        blue: room.game.hands.blue.length,
        red: room.game.hands.red.length,
      },
      objects: room.game.objects.map((object) => objectView(object, side)),
    },
  };
}

function broadcastRoom(room) {
  for (const player of room.players.values()) {
    if (player.connected && player.socketId) {
      io.to(player.socketId).emit("room-state", roomState(room, player.id));
    }
  }
}

function membershipFor(socket) {
  const membership = socketMembership.get(socket.id);
  if (!membership) return null;
  const room = rooms.get(membership.roomCode);
  if (!room) return null;
  const player = room.players.get(membership.clientId);
  if (!player) return null;
  return { membership, room, player };
}

function joinSocketToRoom(socket, room, clientId) {
  socket.join(room.code);
  socketMembership.set(socket.id, { roomCode: room.code, clientId });
}

io.on("connection", (socket) => {
  socket.on("create-room", (payload, callback = () => {}) => {
    try {
      const clientId = String(payload?.clientId || crypto.randomUUID());
      const room = createRoom(clientId, payload?.name, socket.id);
      joinSocketToRoom(socket, room, clientId);
      const player = room.players.get(clientId);
      appendActivity(room, player, `${player.name} 创建了房间`, "room");
      callback({ ok: true, roomCode: room.code });
      broadcastRoom(room);
    } catch (error) {
      callback({ ok: false, message: error.message });
    }
  });

  socket.on("join-room", (payload, callback = () => {}) => {
    const code = String(payload?.roomCode || "").replace(/\D/g, "").slice(0, 6);
    const room = rooms.get(code);
    if (!room) {
      callback({ ok: false, message: "没有找到这个房间，请检查房间号。" });
      return;
    }
    const clientId = String(payload?.clientId || crypto.randomUUID());
    let player = room.players.get(clientId);
    if (!player) {
      player = {
        id: clientId,
        name: cleanName(payload?.name),
        side: chooseSide(room),
        socketId: socket.id,
        connected: true,
      };
      room.players.set(clientId, player);
      appendActivity(
        room,
        player,
        `${player.name} 加入了房间（${sideLabel(player.side)}）`,
        "room",
      );
    } else {
      const wasDisconnected = !player.connected;
      player.name = cleanName(payload?.name || player.name);
      player.socketId = socket.id;
      player.connected = true;
      if (wasDisconnected) {
        appendActivity(room, player, `${player.name} 重新连接了房间`, "room");
      }
    }
    room.lastActiveAt = Date.now();
    joinSocketToRoom(socket, room, clientId);
    callback({ ok: true, roomCode: room.code });
    broadcastRoom(room);
  });

  socket.on("reset-game", ({ mapId } = {}, callback = () => {}) => {
    const context = membershipFor(socket);
    if (!context) return callback({ ok: false, message: "尚未加入房间。" });
    if (context.player.id !== context.room.hostId) {
      return callback({ ok: false, message: "只有房主可以重置游戏。" });
    }
    if (!mapById(mapId)) {
      return callback({ ok: false, message: "地图不存在。" });
    }
    resetGame(context.room, mapId);
    const map = mapById(mapId);
    appendActivity(
      context.room,
      context.player,
      `${context.player.name} 选择「${map.name}」并重新开局，双方各随机移除 4 张卡牌`,
      "reset",
    );
    broadcastRoom(context.room);
    return callback({ ok: true });
  });

  socket.on("draw-card", (_payload, callback = () => {}) => {
    const context = membershipFor(socket);
    if (!context) return callback({ ok: false, message: "尚未加入房间。" });
    const side = context.player.side;
    if (!side) {
      return callback({ ok: false, message: "观战者不能抽牌。" });
    }
    if (!context.room.game.mapId) {
      return callback({ ok: false, message: "请先由房主选择地图并重置。" });
    }
    const cardId = context.room.game.decks[side].pop();
    if (!cardId) {
      return callback({ ok: false, message: "牌堆已经空了。" });
    }
    context.room.game.hands[side].push(cardId);
    context.room.lastActiveAt = Date.now();
    appendActivity(
      context.room,
      context.player,
      `${context.player.name} 抽了一张牌`,
      "draw",
    );
    broadcastRoom(context.room);
    return callback({ ok: true });
  });

  socket.on("play-card", ({ cardId, x, y } = {}, callback = () => {}) => {
    const context = membershipFor(socket);
    if (!context) return callback({ ok: false, message: "尚未加入房间。" });
    const side = context.player.side;
    if (!side) return callback({ ok: false, message: "观战者没有手牌。" });
    const hand = context.room.game.hands[side];
    const index = hand.indexOf(cardId);
    if (index < 0) return callback({ ok: false, message: "手牌中没有这张牌。" });
    hand.splice(index, 1);
    const card = cardView(cardId);
    const size = config.objectSizes.card;
    const placedX = Math.max(
      0,
      Math.min(
        config.world.width - size.width,
        Number.isFinite(x) ? x : 748,
      ),
    );
    const placedY = Math.max(
      0,
      Math.min(
        config.world.height - size.height,
        Number.isFinite(y) ? y : 438,
      ),
    );
    context.room.game.topZ += 1;
    const object = {
      id: `card-${Date.now()}-${objectSequence++}`,
      type: "card",
      cardId,
      side: card.side,
      frontAsset: card.asset,
      faceUp: isCardCenterOnMap(placedX, placedY),
      x: placedX,
      y: placedY,
      z: context.room.game.topZ,
    };
    context.room.game.objects.push(object);
    context.room.lastActiveAt = Date.now();
    appendActivity(
      context.room,
      context.player,
      `${context.player.name} 将一张${sideLabel(card.side)}卡牌放到桌面（${
        object.faceUp ? "正面" : "背面"
      }）`,
      "play",
    );
    broadcastRoom(context.room);
    return callback({ ok: true });
  });

  socket.on("flip-card", ({ id } = {}, callback = () => {}) => {
    const context = membershipFor(socket);
    if (!context) return callback({ ok: false, message: "尚未加入房间。" });
    const object = context.room.game.objects.find((entry) => entry.id === id);
    if (!object || object.type !== "card") {
      return callback({ ok: false, message: "没有找到这张卡牌。" });
    }
    object.faceUp = !object.faceUp;
    context.room.game.topZ += 1;
    object.z = context.room.game.topZ;
    context.room.lastActiveAt = Date.now();
    appendActivity(
      context.room,
      context.player,
      `${context.player.name} 将${objectLabel(object)}翻到${
        object.faceUp ? "正面" : "背面"
      }`,
      "flip",
    );
    broadcastRoom(context.room);
    return callback({ ok: true, faceUp: object.faceUp });
  });

  socket.on("view-card", ({ id } = {}, callback = () => {}) => {
    const context = membershipFor(socket);
    if (!context) return callback({ ok: false, message: "尚未加入房间。" });
    const object = context.room.game.objects.find((entry) => entry.id === id);
    if (!object || object.type !== "card") {
      return callback({ ok: false, message: "没有找到这张卡牌。" });
    }
    if (!object.faceUp && context.player.side !== object.side) {
      return callback({
        ok: false,
        message: "这张牌当前盖着，只有对应颜色的玩家可以查看正面。",
      });
    }
    return callback({
      ok: true,
      asset: object.frontAsset,
      side: object.side,
      faceUp: object.faceUp,
    });
  });

  socket.on("return-card", ({ id } = {}, callback = () => {}) => {
    const context = membershipFor(socket);
    if (!context) return callback({ ok: false, message: "尚未加入房间。" });
    const index = context.room.game.objects.findIndex((entry) => entry.id === id);
    const object = context.room.game.objects[index];
    if (!object || object.type !== "card") {
      return callback({ ok: false, message: "没有找到这张卡牌。" });
    }
    if (!context.player.side || context.player.side !== object.side) {
      return callback({
        ok: false,
        message: "只能取回与自己颜色相同的卡牌。",
      });
    }
    context.room.game.objects.splice(index, 1);
    context.room.game.hands[object.side].push(object.cardId);
    appendActivity(
      context.room,
      context.player,
      `${context.player.name} 将一张${sideLabel(object.side)}卡牌取回手牌`,
      "return",
    );
    broadcastRoom(context.room);
    return callback({ ok: true });
  });

  socket.on("duplicate-star", ({ id } = {}, callback = () => {}) => {
    const context = membershipFor(socket);
    if (!context) return callback({ ok: false, message: "尚未加入房间。" });
    if (!context.player.side) {
      return callback({ ok: false, message: "观战者不能增减星星标记。" });
    }
    const source = context.room.game.objects.find(
      (entry) => entry.id === id && entry.type === "star",
    );
    if (!source) {
      return callback({ ok: false, message: "没有找到这个星星标记。" });
    }
    context.room.game.topZ += 1;
    const star = createStarObject(
      source.x + config.objectSizes.star.width * 0.7,
      source.y + config.objectSizes.star.height * 0.7,
      context.room.game.topZ,
    );
    context.room.game.objects.push(star);
    appendActivity(
      context.room,
      context.player,
      `${context.player.name} 复制了一个星星标记`,
      "star",
    );
    broadcastRoom(context.room);
    return callback({ ok: true, id: star.id });
  });

  socket.on("delete-star", ({ id } = {}, callback = () => {}) => {
    const context = membershipFor(socket);
    if (!context) return callback({ ok: false, message: "尚未加入房间。" });
    if (!context.player.side) {
      return callback({ ok: false, message: "观战者不能增减星星标记。" });
    }
    const index = context.room.game.objects.findIndex(
      (entry) => entry.id === id && entry.type === "star",
    );
    if (index < 0) {
      return callback({ ok: false, message: "没有找到这个星星标记。" });
    }
    context.room.game.objects.splice(index, 1);
    appendActivity(
      context.room,
      context.player,
      `${context.player.name} 删除了一个星星标记`,
      "star",
    );
    broadcastRoom(context.room);
    return callback({ ok: true });
  });

  socket.on("save-star-layout", async (_payload, callback = () => {}) => {
    const context = membershipFor(socket);
    if (!context) return callback({ ok: false, message: "尚未加入房间。" });
    if (context.player.id !== context.room.hostId) {
      return callback({ ok: false, message: "只有房主可以永久保存星星布局。" });
    }
    const map = mapById(context.room.game.mapId);
    if (!map) return callback({ ok: false, message: "请先选择地图。" });
    const rect = config.mapRect;
    const size = config.objectSizes.star;
    const stars = context.room.game.objects
      .filter((object) => object.type === "star")
      .map((object) => [
        Number(
          Math.max(
            0,
            Math.min(1, (object.x + size.width / 2 - rect.x) / rect.width),
          ).toFixed(4),
        ),
        Number(
          Math.max(
            0,
            Math.min(1, (object.y + size.height / 2 - rect.y) / rect.height),
          ).toFixed(4),
        ),
      ]);
    map.stars = stars;
    try {
      await fs.promises.writeFile(
        CONFIG_PATH,
        `${JSON.stringify(config, null, 2)}\n`,
        "utf8",
      );
    } catch (error) {
      return callback({
        ok: false,
        message: `保存配置失败：${error.message}`,
      });
    }
    appendActivity(
      context.room,
      context.player,
      `${context.player.name} 永久保存了「${map.name}」的星星布局（${stars.length} 个）`,
      "star",
    );
    broadcastRoom(context.room);
    return callback({ ok: true, count: stars.length });
  });

  socket.on("hand-card-focus", ({ cardId, active } = {}) => {
    const context = membershipFor(socket);
    if (!context?.player.side) return;
    if (active) {
      const index = context.room.game.hands[context.player.side].indexOf(cardId);
      if (index < 0) return;
      socket.to(context.room.code).emit("hand-focus", {
        side: context.player.side,
        index,
        active: true,
      });
      return;
    }
    socket.to(context.room.code).emit("hand-focus", {
      side: context.player.side,
      active: false,
    });
  });

  socket.on(
    "move-object",
    ({ id, x, y, bringToFront = false, finished = false } = {}) => {
    const context = membershipFor(socket);
    if (!context) return;
    const object = context.room.game.objects.find((entry) => entry.id === id);
    if (!object) return;
    const size =
      object.type === "star"
        ? config.objectSizes.star
        : config.objectSizes.card;
    object.x = Math.max(
      0,
      Math.min(config.world.width - size.width, Number(x) || 0),
    );
    object.y = Math.max(
      0,
      Math.min(config.world.height - size.height, Number(y) || 0),
    );
    if (bringToFront) {
      context.room.game.topZ += 1;
      object.z = context.room.game.topZ;
    }
    context.room.lastActiveAt = Date.now();
    io.to(context.room.code).emit("object-moved", {
      id: object.id,
      x: object.x,
      y: object.y,
      z: object.z,
    });
    if (finished) {
      appendActivity(
        context.room,
        context.player,
        `${context.player.name} 移动了${objectLabel(object)}`,
        "move",
      );
    }
  });

  socket.on("request-state", () => {
    const context = membershipFor(socket);
    if (context) socket.emit("room-state", roomState(context.room, context.player.id));
  });

  socket.on("disconnect", () => {
    const membership = socketMembership.get(socket.id);
    socketMembership.delete(socket.id);
    if (!membership) return;
    const room = rooms.get(membership.roomCode);
    const player = room?.players.get(membership.clientId);
    if (!room || !player || player.socketId !== socket.id) return;
    player.connected = false;
    player.socketId = null;
    room.lastActiveAt = Date.now();
    appendActivity(room, player, `${player.name} 离开了房间`, "room");
    broadcastRoom(room);
  });
});

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    const anyoneConnected = [...room.players.values()].some(
      (player) => player.connected,
    );
    if (!anyoneConnected && now - room.lastActiveAt > 2 * 60 * 60 * 1000) {
      rooms.delete(code);
    }
  }
}, 10 * 60 * 1000).unref();

server.listen(PORT, "0.0.0.0", () => {
  console.log(`玩具大乱斗在线桌面已启动：http://localhost:${PORT}`);
});
