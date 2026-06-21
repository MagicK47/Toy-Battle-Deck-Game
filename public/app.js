const socket = io({ reconnection: true });

const elements = {
  lobby: document.querySelector("#lobby"),
  game: document.querySelector("#game"),
  playerName: document.querySelector("#playerName"),
  roomCodeInput: document.querySelector("#roomCodeInput"),
  createRoomButton: document.querySelector("#createRoomButton"),
  joinRoomButton: document.querySelector("#joinRoomButton"),
  lobbyError: document.querySelector("#lobbyError"),
  roomCodeLabel: document.querySelector("#roomCodeLabel"),
  copyInviteButton: document.querySelector("#copyInviteButton"),
  playerList: document.querySelector("#playerList"),
  manualButton: document.querySelector("#manualButton"),
  historyButton: document.querySelector("#historyButton"),
  resetButton: document.querySelector("#resetButton"),
  connectionBanner: document.querySelector("#connectionBanner"),
  tableViewport: document.querySelector("#tableViewport"),
  gameWorld: document.querySelector("#gameWorld"),
  mobileTableControls: document.querySelector("#mobileTableControls"),
  tableZoomOut: document.querySelector("#tableZoomOut"),
  tableZoomReset: document.querySelector("#tableZoomReset"),
  tableZoomIn: document.querySelector("#tableZoomIn"),
  tableZoomLabel: document.querySelector("#tableZoomLabel"),
  saveStarLayoutButton: document.querySelector("#saveStarLayoutButton"),
  mapImage: document.querySelector("#mapImage"),
  mapPlaceholder: document.querySelector("#mapPlaceholder"),
  objectLayer: document.querySelector("#objectLayer"),
  blueDeck: document.querySelector("#blueDeck"),
  redDeck: document.querySelector("#redDeck"),
  blueDeckCount: document.querySelector("#blueDeckCount"),
  redDeckCount: document.querySelector("#redDeckCount"),
  blueHandCount: document.querySelector("#blueHandCount"),
  redHandCount: document.querySelector("#redHandCount"),
  bluePlayerName: document.querySelector("#bluePlayerName"),
  redPlayerName: document.querySelector("#redPlayerName"),
  blueHandPreview: document.querySelector("#blueHandPreview"),
  redHandPreview: document.querySelector("#redHandPreview"),
  perspectiveLabel: document.querySelector("#perspectiveLabel"),
  handTray: document.querySelector("#handTray"),
  handSideBadge: document.querySelector("#handSideBadge"),
  handCards: document.querySelector("#handCards"),
  mapModal: document.querySelector("#mapModal"),
  mapGrid: document.querySelector("#mapGrid"),
  closeMapModal: document.querySelector("#closeMapModal"),
  manualModal: document.querySelector("#manualModal"),
  closeManualModal: document.querySelector("#closeManualModal"),
  manualImage: document.querySelector("#manualImage"),
  manualPrevious: document.querySelector("#manualPrevious"),
  manualNext: document.querySelector("#manualNext"),
  manualTitle: document.querySelector("#manualTitle"),
  manualPageLabel: document.querySelector("#manualPageLabel"),
  manualZoomOut: document.querySelector("#manualZoomOut"),
  manualZoomReset: document.querySelector("#manualZoomReset"),
  manualZoomIn: document.querySelector("#manualZoomIn"),
  manualZoomLabel: document.querySelector("#manualZoomLabel"),
  historyModal: document.querySelector("#historyModal"),
  closeHistoryModal: document.querySelector("#closeHistoryModal"),
  activityList: document.querySelector("#activityList"),
  cardActionMenu: document.querySelector("#cardActionMenu"),
  cardActionTitle: document.querySelector("#cardActionTitle"),
  flipCardButton: document.querySelector("#flipCardButton"),
  viewCardButton: document.querySelector("#viewCardButton"),
  returnCardButton: document.querySelector("#returnCardButton"),
  starActionMenu: document.querySelector("#starActionMenu"),
  duplicateStarButton: document.querySelector("#duplicateStarButton"),
  deleteStarButton: document.querySelector("#deleteStarButton"),
  cardImageModal: document.querySelector("#cardImageModal"),
  cardImageTitle: document.querySelector("#cardImageTitle"),
  cardPreviewImage: document.querySelector("#cardPreviewImage"),
  closeCardImageModal: document.querySelector("#closeCardImageModal"),
  toast: document.querySelector("#toast"),
};

const manuals = {
  rules: {
    title: "游戏规则",
    pages: Array.from(
      { length: 6 },
      (_, index) => `/assets/manual/rules/page-${index + 1}.jpg`,
    ),
  },
  "player-aid": {
    title: "卡牌与地图技能",
    pages: Array.from(
      { length: 2 },
      (_, index) => `/assets/manual/player-aid/page-${index + 1}.jpg`,
    ),
  },
};

const clientId =
  localStorage.getItem("toyBattleClientId") ||
  (crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
localStorage.setItem("toyBattleClientId", clientId);

let config = null;
let state = null;
let activeObjectDrag = null;
let activeHandDrag = null;
let fitFrame = null;
let activeManual = "rules";
let activeManualPage = 0;
let activeCardMenuObjectId = null;
let activeStarMenuObjectId = null;
let activeViewportPan = null;
let mobileCameraFocus = null;
let worldView = { scale: 1, left: 0, top: 0, mobile: false };
let worldBaseScale = 1;
let worldZoom = 1;
let manualZoom = 1;
const handFocus = { blue: null, red: null };
const handFocusTimers = { blue: null, red: null };
let seenActivityIds = new Set();

const DRAG_START_DISTANCE = 8;
const mobileLayoutQuery = window.matchMedia("(max-width: 900px)");

function cleanRoomCode(value) {
  return String(value || "").replace(/\D/g, "").slice(0, 6);
}

function currentName() {
  const name = elements.playerName.value.trim().slice(0, 16) || "玩家";
  localStorage.setItem("toyBattlePlayerName", name);
  return name;
}

function showError(message = "") {
  elements.lobbyError.textContent = message;
}

function toast(message) {
  if (!message) return;
  const item = document.createElement("div");
  item.className = "toast-item";
  item.textContent = message;
  elements.toast.append(item);
  while (elements.toast.children.length > 3) {
    elements.toast.firstElementChild?.remove();
  }
  requestAnimationFrame(() => item.classList.add("visible"));
  setTimeout(() => {
    item.classList.remove("visible");
    setTimeout(() => item.remove(), 180);
  }, 3200);
}

function setBusy(button, busy) {
  button.disabled = busy;
  button.dataset.label ||= button.textContent;
  button.textContent = busy ? "请稍候…" : button.dataset.label;
}

function enterGame(roomCode) {
  elements.lobby.classList.add("hidden");
  elements.game.classList.remove("hidden");
  elements.roomCodeLabel.textContent = roomCode;
  const url = new URL(window.location.href);
  url.searchParams.set("room", roomCode);
  history.replaceState(null, "", url);
  fitWorld();
}

function createRoom() {
  showError();
  setBusy(elements.createRoomButton, true);
  socket.emit(
    "create-room",
    { clientId, name: currentName() },
    (response) => {
      setBusy(elements.createRoomButton, false);
      if (!response?.ok) {
        showError(response?.message || "创建房间失败。");
        return;
      }
      enterGame(response.roomCode);
    },
  );
}

function joinRoom() {
  showError();
  const roomCode = cleanRoomCode(elements.roomCodeInput.value);
  elements.roomCodeInput.value = roomCode;
  if (roomCode.length !== 6) {
    showError("请输入 6 位房间号。");
    return;
  }
  setBusy(elements.joinRoomButton, true);
  socket.emit(
    "join-room",
    { clientId, name: currentName(), roomCode },
    (response) => {
      setBusy(elements.joinRoomButton, false);
      if (!response?.ok) {
        showError(response?.message || "加入房间失败。");
        return;
      }
      enterGame(response.roomCode);
    },
  );
}

function playerForSide(side) {
  return state?.players.find((player) => player.side === side);
}

function renderPlayers() {
  elements.playerList.innerHTML = "";
  for (const player of state.players) {
    const pill = document.createElement("div");
    const sideClass = player.side || "spectator";
    pill.className = `player-pill player-${sideClass}${player.connected ? "" : " disconnected"}`;
    const tags = [
      player.id === state.hostId ? "房主" : "",
      player.side ? "" : "观战",
    ].filter(Boolean);
    pill.innerHTML = `<i class="presence-dot"></i><span>${escapeHtml(player.name)}</span>${tags.map((tag) => `<small>${tag}</small>`).join("")}`;
    elements.playerList.append(pill);
  }
  const bluePlayer = playerForSide("blue");
  const redPlayer = playerForSide("red");
  elements.bluePlayerName.textContent = bluePlayer?.name || "等待玩家";
  elements.redPlayerName.textContent = redPlayer?.name || "等待玩家";
}

function renderActivityHistory() {
  elements.activityList.innerHTML = "";
  const entries = [...(state?.activity || [])].reverse();
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "activity-empty";
    empty.textContent = "还没有操作记录";
    elements.activityList.append(empty);
    return;
  }
  for (const entry of entries) {
    const row = document.createElement("article");
    row.className = "activity-entry";
    row.dataset.type = entry.type || "action";
    const time = new Date(entry.timestamp).toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    row.innerHTML = `<time>${time}</time><i></i><p>${escapeHtml(entry.message)}</p>`;
    elements.activityList.append(row);
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderMap() {
  const rotated = usesBluePerspective();
  elements.gameWorld.classList.toggle("blue-perspective", rotated);
  elements.perspectiveLabel.textContent = rotated
    ? "蓝方视角 · 蓝色基地在下"
    : state.self?.side === "red"
      ? "红方视角 · 红色基地在下"
      : "观战视角 · 红色基地在下";
  const map = config.maps.find((entry) => entry.id === state.game.mapId);
  if (!map) {
    elements.mapImage.classList.add("hidden");
    elements.mapPlaceholder.classList.remove("hidden");
    return;
  }
  if (elements.mapImage.dataset.mapId !== map.id) {
    elements.mapImage.src = map.asset;
    elements.mapImage.alt = map.name;
    elements.mapImage.dataset.mapId = map.id;
  }
  elements.mapImage.classList.toggle("rotated", rotated);
  elements.mapImage.classList.remove("hidden");
  elements.mapPlaceholder.classList.add("hidden");
}

function usesBluePerspective() {
  return state?.self?.side === "blue";
}

function objectSize(object) {
  return object.type === "star"
    ? config.objectSizes.star
    : config.objectSizes.card;
}

function canonicalToView(object) {
  return ToyBattlePerspective.transformPosition(
    object,
    objectSize(object),
    config.world,
    usesBluePerspective(),
  );
}

function viewToCanonical(x, y, size) {
  return ToyBattlePerspective.transformPosition(
    { x, y },
    size,
    config.world,
    usesBluePerspective(),
  );
}

function updateObjectElement(element, object) {
  if (activeObjectDrag?.id !== object.id) {
    const view = canonicalToView(object);
    element.style.left = `${view.x}px`;
    element.style.top = `${view.y}px`;
  }
  const size = objectSize(object);
  element.style.width = `${size.width}px`;
  element.style.height = `${size.height}px`;
  element.style.zIndex = object.z;
  element.classList.toggle(
    "face-down",
    object.type === "card" && object.faceUp === false,
  );
  element.dataset.faceUp = object.type === "card" ? String(object.faceUp) : "";
  element.dataset.side = object.side || "";
  if (element.src !== new URL(object.asset, location.href).href) {
    element.src = object.asset;
  }
}

function renderObjects() {
  const incoming = new Set(state.game.objects.map((object) => object.id));
  if (activeCardMenuObjectId && !incoming.has(activeCardMenuObjectId)) {
    closeCardActionMenu();
  }
  for (const child of [...elements.objectLayer.children]) {
    if (!incoming.has(child.dataset.objectId)) child.remove();
  }

  for (const object of state.game.objects) {
    let element = elements.objectLayer.querySelector(
      `[data-object-id="${CSS.escape(object.id)}"]`,
    );
    if (!element) {
      element = document.createElement("img");
      element.className = `board-object object-${object.type}`;
      element.dataset.objectId = object.id;
      element.draggable = false;
      element.title =
        object.type === "card"
          ? "拖动可移动；点击可翻面或查看图片"
          : "拖动星星标记";
      element.addEventListener("contextmenu", (event) => event.preventDefault());
      element.alt = object.type === "star" ? "星星标记" : "部队板块";
      element.addEventListener("pointerdown", beginObjectDrag);
      elements.objectLayer.append(element);
    }
    updateObjectElement(element, object);
  }
}

function renderDecksAndHands() {
  elements.blueDeckCount.textContent = state.game.deckCounts.blue;
  elements.redDeckCount.textContent = state.game.deckCounts.red;
  elements.blueHandCount.textContent = `手牌 ${state.game.handCounts.blue} 张`;
  elements.redHandCount.textContent = `手牌 ${state.game.handCounts.red} 张`;
  renderOpponentHandPreview("blue");
  renderOpponentHandPreview("red");

  const side = state.self?.side;
  elements.blueDeck.disabled = side !== "blue" || !state.game.mapId;
  elements.redDeck.disabled = side !== "red" || !state.game.mapId;

  elements.handSideBadge.className = "side-badge";
  if (side === "blue") {
    elements.handSideBadge.classList.add("blue");
    elements.handSideBadge.textContent = "蓝方";
  } else if (side === "red") {
    elements.handSideBadge.classList.add("red");
    elements.handSideBadge.textContent = "红方";
  } else {
    elements.handSideBadge.textContent = "观战";
  }

  elements.handCards.innerHTML = "";
  if (!state.game.hand.length) {
    const empty = document.createElement("p");
    empty.className = "empty-hand";
    empty.textContent = side ? "还没有手牌，点击自己的牌堆抽一张" : "观战模式没有手牌";
    elements.handCards.append(empty);
    return;
  }

  for (const card of state.game.hand) {
    const image = document.createElement("img");
    image.className = "hand-card";
    image.src = card.asset;
    image.alt = "手牌";
    image.draggable = false;
    image.dataset.cardId = card.id;
    image.addEventListener("pointerdown", beginHandDrag);
    elements.handCards.append(image);
  }
}

function renderOpponentHandPreview(side) {
  const container =
    side === "blue" ? elements.blueHandPreview : elements.redHandPreview;
  const count = state.game.handCounts[side];
  const hidden = state.self?.side === side || count === 0;
  container.classList.toggle("hidden", hidden);
  container.innerHTML = "";
  if (hidden) return;
  const availableWidth = 250;
  const cardWidth = 42;
  const step = count <= 1 ? 0 : (availableWidth - cardWidth) / (count - 1);
  for (let index = 0; index < count; index += 1) {
    const image = document.createElement("img");
    image.className = "opponent-hand-card";
    image.src = "/assets/cards/card-back.png";
    image.alt = `${side === "blue" ? "蓝方" : "红方"}手牌背面`;
    image.style.left = `${index * step}px`;
    image.style.zIndex = String(index + 1);
    if (handFocus[side] === index) {
      image.classList.add(side === "blue" ? "highlight-blue" : "highlight-red");
      image.style.zIndex = "100";
    }
    container.append(image);
  }
}

function renderState() {
  if (!state || !config) return;
  enterGame(state.roomCode);
  renderPlayers();
  renderMap();
  renderObjects();
  renderDecksAndHands();
  renderActivityHistory();
  elements.resetButton.classList.toggle("hidden", !state.self?.isHost);
  elements.saveStarLayoutButton.classList.toggle(
    "hidden",
    !state.self?.isHost || !state.game.mapId,
  );
  if (state.self?.isHost && !state.game.mapId) openMapModal();
}

function drawCard() {
  socket.emit("draw-card", {}, (response) => {
    if (!response?.ok) toast(response?.message || "抽牌失败。");
  });
}

function worldPoint(clientX, clientY) {
  const rect = elements.gameWorld.getBoundingClientRect();
  const scaleX = rect.width / config.world.width;
  const scaleY = rect.height / config.world.height;
  return {
    x: (clientX - rect.left) / scaleX,
    y: (clientY - rect.top) / scaleY,
  };
}

function isMobileLayout() {
  return mobileLayoutQuery.matches;
}

function cameraCenterForFocus(focus) {
  if (focus === "opponent") return { x: 210, y: 500 };
  if (focus === "self") return { x: 1390, y: 500 };
  return { x: 800, y: 500 };
}

function canPanWorld() {
  if (!config) return false;
  return (
    isMobileLayout() ||
    config.world.width * worldView.scale > elements.tableViewport.clientWidth ||
    config.world.height * worldView.scale > elements.tableViewport.clientHeight
  );
}

function updateTableZoomLabel() {
  elements.tableZoomLabel.textContent =
    worldZoom === 1 ? "适应" : `${Math.round(worldZoom * 100)}%`;
  elements.tableZoomOut.disabled = worldZoom <= 0.8;
  elements.tableZoomIn.disabled = worldZoom >= 2.2;
}

function setWorldZoom(nextZoom) {
  if (!config) return;
  const viewport = {
    width: elements.tableViewport.clientWidth,
    height: elements.tableViewport.clientHeight,
  };
  const center = {
    x: (viewport.width / 2 - worldView.left) / worldView.scale,
    y: (viewport.height / 2 - worldView.top) / worldView.scale,
  };
  worldZoom = Math.max(0.8, Math.min(2.2, nextZoom));
  const scale = worldBaseScale * worldZoom;
  const position = ToyBattlePerspective.cameraPositionForCenter(
    center,
    viewport,
    config.world,
    scale,
  );
  mobileCameraFocus = null;
  applyWorldView(position.left, position.top, scale);
  updateCameraControls();
  updateTableZoomLabel();
}

function updateCameraControls() {
  for (const button of elements.mobileTableControls.querySelectorAll("button")) {
    button.classList.toggle(
      "active",
      button.dataset.cameraFocus === mobileCameraFocus,
    );
  }
}

function applyWorldView(left, top, scale = worldView.scale) {
  const viewportWidth = elements.tableViewport.clientWidth;
  const viewportHeight = elements.tableViewport.clientHeight;
  const scaledWidth = config.world.width * scale;
  const scaledHeight = config.world.height * scale;
  const clampedLeft =
    scaledWidth <= viewportWidth
      ? (viewportWidth - scaledWidth) / 2
      : Math.max(viewportWidth - scaledWidth, Math.min(0, left));
  const clampedTop =
    scaledHeight <= viewportHeight
      ? (viewportHeight - scaledHeight) / 2
      : Math.max(viewportHeight - scaledHeight, Math.min(0, top));
  worldView = {
    scale,
    left: clampedLeft,
    top: clampedTop,
    mobile: isMobileLayout(),
  };
  elements.gameWorld.style.left = `${clampedLeft}px`;
  elements.gameWorld.style.top = `${clampedTop}px`;
  elements.gameWorld.style.transform = `scale(${scale})`;
}

function focusWorldRegion(focus, smooth = true) {
  if (!isMobileLayout() || !config) return;
  mobileCameraFocus = focus;
  const viewport = {
    width: elements.tableViewport.clientWidth,
    height: elements.tableViewport.clientHeight,
  };
  const position = ToyBattlePerspective.cameraPositionForCenter(
    cameraCenterForFocus(focus),
    viewport,
    config.world,
    worldView.scale,
  );
  elements.gameWorld.classList.toggle("camera-animate", smooth);
  applyWorldView(position.left, position.top);
  updateCameraControls();
  if (smooth) {
    setTimeout(
      () => elements.gameWorld.classList.remove("camera-animate"),
      220,
    );
  }
}

function panWorldBy(deltaX, deltaY) {
  if (!canPanWorld()) return;
  mobileCameraFocus = null;
  applyWorldView(worldView.left + deltaX, worldView.top + deltaY);
  updateCameraControls();
}

function autoPanWorld(clientX, clientY) {
  if (!canPanWorld()) return;
  const rect = elements.tableViewport.getBoundingClientRect();
  const edge = 42;
  let deltaX = 0;
  let deltaY = 0;
  if (clientX >= rect.left && clientX < rect.left + edge) deltaX = 14;
  if (clientX <= rect.right && clientX > rect.right - edge) deltaX = -14;
  if (clientY >= rect.top && clientY < rect.top + edge) deltaY = 12;
  if (clientY <= rect.bottom && clientY > rect.bottom - edge) deltaY = -12;
  if (deltaX || deltaY) panWorldBy(deltaX, deltaY);
}

function beginViewportPan(event) {
  if (!canPanWorld() || event.button !== 0 || activeObjectDrag) return;
  if (
    event.target.closest(
      ".board-object, .deck, .mobile-table-controls, .table-zoom-controls, .card-action-menu",
    )
  ) {
    return;
  }
  closeCardActionMenu();
  event.preventDefault();
  elements.tableViewport.setPointerCapture(event.pointerId);
  activeViewportPan = {
    pointerId: event.pointerId,
    clientX: event.clientX,
    clientY: event.clientY,
  };
  elements.tableViewport.classList.add("panning");
}

function moveViewportPan(event) {
  if (!activeViewportPan || event.pointerId !== activeViewportPan.pointerId) {
    return;
  }
  event.preventDefault();
  const deltaX = event.clientX - activeViewportPan.clientX;
  const deltaY = event.clientY - activeViewportPan.clientY;
  activeViewportPan.clientX = event.clientX;
  activeViewportPan.clientY = event.clientY;
  panWorldBy(deltaX, deltaY);
}

function endViewportPan(event) {
  if (!activeViewportPan || event.pointerId !== activeViewportPan.pointerId) {
    return;
  }
  elements.tableViewport.classList.remove("panning");
  if (elements.tableViewport.hasPointerCapture?.(event.pointerId)) {
    elements.tableViewport.releasePointerCapture(event.pointerId);
  }
  activeViewportPan = null;
}

function beginObjectDrag(event) {
  if (!state?.game.mapId || event.button !== 0) return;
  const element = event.currentTarget;
  const id = element.dataset.objectId;
  const object = state.game.objects.find((entry) => entry.id === id);
  if (!object) return;
  closeCardActionMenu();
  closeStarActionMenu();
  event.preventDefault();
  element.setPointerCapture(event.pointerId);
  const point = worldPoint(event.clientX, event.clientY);
  const view = canonicalToView(object);
  activeObjectDrag = {
    id,
    element,
    pointerId: event.pointerId,
    offsetX: point.x - view.x,
    offsetY: point.y - view.y,
    lastEmitAt: 0,
    startClientX: event.clientX,
    startClientY: event.clientY,
    latestClientX: event.clientX,
    latestClientY: event.clientY,
    moved: false,
  };
  element.addEventListener("pointermove", moveObjectDrag);
  element.addEventListener("pointerup", endObjectDrag);
  element.addEventListener("pointercancel", endObjectDrag);
}

function moveObjectDrag(event) {
  if (!activeObjectDrag || event.pointerId !== activeObjectDrag.pointerId) return;
  autoPanWorld(event.clientX, event.clientY);
  activeObjectDrag.latestClientX = event.clientX;
  activeObjectDrag.latestClientY = event.clientY;
  if (!activeObjectDrag.moved) {
    const distance = Math.hypot(
      event.clientX - activeObjectDrag.startClientX,
      event.clientY - activeObjectDrag.startClientY,
    );
    if (distance < DRAG_START_DISTANCE) return;
    activeObjectDrag.moved = true;
    activeObjectDrag.element.classList.add("dragging");
    const currentObject = state.game.objects.find(
      (entry) => entry.id === activeObjectDrag.id,
    );
    if (currentObject) {
      socket.emit("move-object", {
        id: currentObject.id,
        x: currentObject.x,
        y: currentObject.y,
        bringToFront: true,
      });
    }
  }
  const object = state.game.objects.find(
    (entry) => entry.id === activeObjectDrag.id,
  );
  if (!object) return;
  const point = worldPoint(event.clientX, event.clientY);
  const size = objectSize(object);
  const viewX = Math.max(
    0,
    Math.min(config.world.width - size.width, point.x - activeObjectDrag.offsetX),
  );
  const viewY = Math.max(
    0,
    Math.min(config.world.height - size.height, point.y - activeObjectDrag.offsetY),
  );
  const canonical = viewToCanonical(viewX, viewY, size);
  object.x = canonical.x;
  object.y = canonical.y;
  activeObjectDrag.element.style.left = `${viewX}px`;
  activeObjectDrag.element.style.top = `${viewY}px`;
  const now = performance.now();
  if (now - activeObjectDrag.lastEmitAt > 45) {
    activeObjectDrag.lastEmitAt = now;
    socket.emit("move-object", { id: object.id, x: object.x, y: object.y });
  }
}

function cleanupObjectDrag(drag) {
  drag.element.classList.remove("dragging");
  drag.element.removeEventListener("pointermove", moveObjectDrag);
  drag.element.removeEventListener("pointerup", endObjectDrag);
  drag.element.removeEventListener("pointercancel", endObjectDrag);
  if (drag.element.hasPointerCapture?.(drag.pointerId)) {
    drag.element.releasePointerCapture(drag.pointerId);
  }
  if (activeObjectDrag === drag) activeObjectDrag = null;
}

function endObjectDrag(event) {
  if (!activeObjectDrag || event.pointerId !== activeObjectDrag.pointerId) return;
  const drag = activeObjectDrag;
  const object = state.game.objects.find(
    (entry) => entry.id === drag.id,
  );
  if (object && drag.moved) {
    socket.emit("move-object", {
      id: object.id,
      x: object.x,
      y: object.y,
      finished: true,
    });
  }
  cleanupObjectDrag(drag);
  if (object?.type === "card" && !drag.moved && event.type === "pointerup") {
    openCardActionMenu(object.id, event.clientX, event.clientY);
  }
  if (object?.type === "star" && !drag.moved && event.type === "pointerup") {
    openStarActionMenu(object.id, event.clientX, event.clientY);
  }
}

function beginHandDrag(event) {
  if (event.button !== 0 || activeHandDrag) return;
  const source = event.currentTarget;
  activeHandDrag = {
    pointerId: event.pointerId,
    pointerType: event.pointerType,
    source,
    ghost: null,
    cardId: source.dataset.cardId,
    mode: "pending",
    startClientX: event.clientX,
    startClientY: event.clientY,
  };
  socket.emit("hand-card-focus", {
    cardId: source.dataset.cardId,
    active: true,
  });
  window.addEventListener("pointermove", moveHandDrag, { passive: false });
  window.addEventListener("pointerup", endHandDrag);
  window.addEventListener("pointercancel", endHandDrag);
}

function startHandCardDrag(event) {
  if (!activeHandDrag || activeHandDrag.mode !== "pending") return;
  event.preventDefault();
  activeHandDrag.mode = "dragging";
  activeHandDrag.source.classList.add("dragging");
  activeHandDrag.source.setPointerCapture?.(activeHandDrag.pointerId);
  const ghost = document.createElement("img");
  ghost.className = "drag-ghost";
  ghost.src = activeHandDrag.source.src;
  ghost.alt = "";
  ghost.style.left = `${event.clientX}px`;
  ghost.style.top = `${event.clientY}px`;
  document.body.append(ghost);
  activeHandDrag.ghost = ghost;
}

function moveHandDrag(event) {
  if (!activeHandDrag || event.pointerId !== activeHandDrag.pointerId) return;
  if (activeHandDrag.mode === "pending") {
    const deltaX = event.clientX - activeHandDrag.startClientX;
    const deltaY = event.clientY - activeHandDrag.startClientY;
    const gesture = ToyBattlePerspective.classifyHandGesture(
      activeHandDrag.pointerType,
      deltaX,
      deltaY,
      DRAG_START_DISTANCE,
    );
    if (gesture === "pending") return;
    if (gesture === "scroll") {
      cleanupHandDrag();
      return;
    }
    startHandCardDrag(event);
  }
  if (activeHandDrag?.mode !== "dragging") return;
  event.preventDefault();
  autoPanWorld(event.clientX, event.clientY);
  activeHandDrag.ghost.style.left = `${event.clientX}px`;
  activeHandDrag.ghost.style.top = `${event.clientY}px`;
}

function cleanupHandDrag() {
  if (!activeHandDrag) return;
  const drag = activeHandDrag;
  drag.ghost?.remove();
  drag.source.classList.remove("dragging");
  if (drag.source.hasPointerCapture?.(drag.pointerId)) {
    drag.source.releasePointerCapture(drag.pointerId);
  }
  window.removeEventListener("pointermove", moveHandDrag);
  window.removeEventListener("pointerup", endHandDrag);
  window.removeEventListener("pointercancel", endHandDrag);
  socket.emit("hand-card-focus", {
    cardId: drag.cardId,
    active: false,
  });
  activeHandDrag = null;
}

function endHandDrag(event) {
  if (!activeHandDrag || event.pointerId !== activeHandDrag.pointerId) return;
  const drag = activeHandDrag;
  if (drag.mode !== "dragging" || event.type !== "pointerup") {
    cleanupHandDrag();
    return;
  }
  const rect = elements.gameWorld.getBoundingClientRect();
  const viewportRect = elements.tableViewport.getBoundingClientRect();
  const inside =
    event.clientX >= rect.left &&
    event.clientX <= rect.right &&
    event.clientY >= rect.top &&
    event.clientY <= rect.bottom &&
    event.clientX >= viewportRect.left &&
    event.clientX <= viewportRect.right &&
    event.clientY >= viewportRect.top &&
    event.clientY <= viewportRect.bottom;
  if (inside) {
    const point = worldPoint(event.clientX, event.clientY);
    const size = config.objectSizes.card;
    const canonical = viewToCanonical(
      point.x - size.width / 2,
      point.y - size.height / 2,
      size,
    );
    socket.emit(
      "play-card",
      {
        cardId: drag.cardId,
        x: canonical.x,
        y: canonical.y,
      },
      (response) => {
        if (!response?.ok) toast(response?.message || "放置卡牌失败。");
      },
    );
  }
  cleanupHandDrag();
}

function cardObjectById(id) {
  return state?.game.objects.find(
    (object) => object.id === id && object.type === "card",
  );
}

function closeCardActionMenu() {
  elements.cardActionMenu.classList.add("hidden");
  activeCardMenuObjectId = null;
}

function closeStarActionMenu() {
  elements.starActionMenu.classList.add("hidden");
  activeStarMenuObjectId = null;
}

function positionActionMenu(menu, clientX, clientY) {
  menu.classList.remove("hidden");
  const menuRect = menu.getBoundingClientRect();
  const left = Math.max(
    10,
    Math.min(window.innerWidth - menuRect.width - 10, clientX + 12),
  );
  const top = Math.max(
    10,
    Math.min(window.innerHeight - menuRect.height - 10, clientY + 12),
  );
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

function openCardActionMenu(objectId, clientX, clientY) {
  const object = cardObjectById(objectId);
  if (!object) return;
  activeCardMenuObjectId = objectId;
  const sideLabel = object.side === "blue" ? "蓝方" : "红方";
  elements.cardActionTitle.textContent = `${sideLabel}卡牌 · ${
    object.faceUp ? "正面" : "背面"
  }`;
  elements.flipCardButton.textContent = object.faceUp
    ? "翻到背面"
    : "翻到正面";
  elements.returnCardButton.classList.toggle(
    "hidden",
    state.self?.side !== object.side,
  );
  positionActionMenu(elements.cardActionMenu, clientX, clientY);
}

function openStarActionMenu(objectId, clientX, clientY) {
  const object = state?.game.objects.find(
    (entry) => entry.id === objectId && entry.type === "star",
  );
  if (!object || !state.self?.side) return;
  closeCardActionMenu();
  activeStarMenuObjectId = objectId;
  positionActionMenu(elements.starActionMenu, clientX, clientY);
}

function duplicateSelectedStar() {
  const id = activeStarMenuObjectId;
  if (!id) return;
  closeStarActionMenu();
  socket.emit("duplicate-star", { id }, (response) => {
    if (!response?.ok) toast(response?.message || "复制星星失败。");
  });
}

function deleteSelectedStar() {
  const id = activeStarMenuObjectId;
  if (!id) return;
  closeStarActionMenu();
  socket.emit("delete-star", { id }, (response) => {
    if (!response?.ok) toast(response?.message || "删除星星失败。");
  });
}

function saveStarLayout() {
  socket.emit("save-star-layout", {}, (response) => {
    if (!response?.ok) {
      toast(response?.message || "保存星星布局失败。");
      return;
    }
    toast(`已永久保存当前地图的 ${response.count} 个星星位置`);
  });
}

function flipSelectedCard() {
  const id = activeCardMenuObjectId;
  if (!id) return;
  closeCardActionMenu();
  socket.emit("flip-card", { id }, (response) => {
    if (!response?.ok) {
      toast(response?.message || "翻面失败。");
    }
  });
}

function viewSelectedCard() {
  const id = activeCardMenuObjectId;
  if (!id) return;
  closeCardActionMenu();
  socket.emit("view-card", { id }, (response) => {
    if (!response?.ok) {
      toast(response?.message || "现在不能查看这张牌。");
      return;
    }
    elements.cardImageTitle.textContent =
      response.side === "blue" ? "蓝方卡牌原图" : "红方卡牌原图";
    elements.cardPreviewImage.src = response.asset;
    elements.cardImageModal.classList.remove("hidden");
  });
}

function returnSelectedCard() {
  const id = activeCardMenuObjectId;
  if (!id) return;
  closeCardActionMenu();
  socket.emit("return-card", { id }, (response) => {
    if (!response?.ok) {
      toast(response?.message || "取回手牌失败。");
    }
  });
}

function closeCardImageModal() {
  elements.cardImageModal.classList.add("hidden");
  elements.cardPreviewImage.removeAttribute("src");
}

function renderMapChoices() {
  elements.mapGrid.innerHTML = "";
  for (const map of config.maps) {
    const button = document.createElement("button");
    button.className = "map-choice";
    button.type = "button";
    button.innerHTML = `<img src="${map.asset}" alt="${escapeHtml(map.name)}"><span>${escapeHtml(map.name)}</span>`;
    button.addEventListener("click", () => {
      button.disabled = true;
      socket.emit("reset-game", { mapId: map.id }, (response) => {
        button.disabled = false;
        if (!response?.ok) {
          toast(response?.message || "重置失败。");
          return;
        }
        closeMapModal();
      });
    });
    elements.mapGrid.append(button);
  }
}

function openMapModal() {
  if (!state?.self?.isHost) return;
  elements.mapModal.classList.remove("hidden");
}

function closeMapModal() {
  if (!state?.game.mapId) return;
  elements.mapModal.classList.add("hidden");
}

function applyManualZoom() {
  elements.manualImage.style.width = `${manualZoom * 100}%`;
  elements.manualZoomLabel.textContent = `${Math.round(manualZoom * 100)}%`;
  elements.manualZoomOut.disabled = manualZoom <= 0.75;
  elements.manualZoomIn.disabled = manualZoom >= 3;
}

function renderManual() {
  const manual = manuals[activeManual];
  activeManualPage = Math.max(
    0,
    Math.min(activeManualPage, manual.pages.length - 1),
  );
  elements.manualImage.src = manual.pages[activeManualPage];
  elements.manualImage.alt = `${manual.title}第 ${activeManualPage + 1} 页`;
  elements.manualTitle.textContent = manual.title;
  elements.manualPageLabel.textContent = `${activeManualPage + 1} / ${manual.pages.length}`;
  elements.manualPrevious.disabled = activeManualPage === 0;
  elements.manualNext.disabled = activeManualPage === manual.pages.length - 1;
  applyManualZoom();
  for (const tab of elements.manualModal.querySelectorAll(".manual-tab")) {
    tab.classList.toggle("active", tab.dataset.manual === activeManual);
  }
  elements.manualImage.closest(".manual-page-wrap").scrollTo(0, 0);
}

function openManualModal(manual = activeManual) {
  activeManual = manual;
  activeManualPage = 0;
  manualZoom = 1;
  renderManual();
  elements.manualModal.classList.remove("hidden");
}

function closeManualModal() {
  elements.manualModal.classList.add("hidden");
}

function openHistoryModal() {
  renderActivityHistory();
  elements.historyModal.classList.remove("hidden");
  elements.activityList.scrollTop = 0;
}

function closeHistoryModal() {
  elements.historyModal.classList.add("hidden");
}

function setManualZoom(nextZoom) {
  const wrapper = elements.manualImage.closest(".manual-page-wrap");
  const centerX = wrapper.scrollLeft + wrapper.clientWidth / 2;
  const centerY = wrapper.scrollTop + wrapper.clientHeight / 2;
  const ratioX = wrapper.scrollWidth ? centerX / wrapper.scrollWidth : 0.5;
  const ratioY = wrapper.scrollHeight ? centerY / wrapper.scrollHeight : 0.5;
  manualZoom = Math.max(0.75, Math.min(3, nextZoom));
  applyManualZoom();
  requestAnimationFrame(() => {
    wrapper.scrollLeft = ratioX * wrapper.scrollWidth - wrapper.clientWidth / 2;
    wrapper.scrollTop = ratioY * wrapper.scrollHeight - wrapper.clientHeight / 2;
  });
}

function fitWorld() {
  cancelAnimationFrame(fitFrame);
  fitFrame = requestAnimationFrame(() => {
    if (!config) return;
    const viewport = elements.tableViewport;
    if (isMobileLayout()) {
      const viewportSize = {
        width: viewport.clientWidth,
        height: viewport.clientHeight,
      };
      const previousCenter =
        worldView.mobile && worldView.scale
          ? {
              x:
                (viewportSize.width / 2 - worldView.left) /
                worldView.scale,
              y:
                (viewportSize.height / 2 - worldView.top) /
                worldView.scale,
            }
          : null;
      worldBaseScale = ToyBattlePerspective.mobileWorldScale(
        viewportSize,
        config.world,
      );
      const scale = worldBaseScale * worldZoom;
      if (!mobileCameraFocus && previousCenter) {
        const position = ToyBattlePerspective.cameraPositionForCenter(
          previousCenter,
          viewportSize,
          config.world,
          scale,
        );
        applyWorldView(position.left, position.top, scale);
      } else {
        if (!mobileCameraFocus) {
          mobileCameraFocus = state?.self?.side ? "self" : "map";
        }
        const position = ToyBattlePerspective.cameraPositionForCenter(
          cameraCenterForFocus(mobileCameraFocus),
          viewportSize,
          config.world,
          scale,
        );
        applyWorldView(position.left, position.top, scale);
      }
      updateCameraControls();
      updateTableZoomLabel();
      return;
    }
    worldBaseScale = Math.min(
      viewport.clientWidth / config.world.width,
      viewport.clientHeight / config.world.height,
    );
    const scale = worldBaseScale * worldZoom;
    const left = (viewport.clientWidth - config.world.width * scale) / 2;
    const top = (viewport.clientHeight - config.world.height * scale) / 2;
    mobileCameraFocus = null;
    applyWorldView(left, top, scale);
    updateCameraControls();
    updateTableZoomLabel();
  });
}

elements.createRoomButton.addEventListener("click", createRoom);
elements.joinRoomButton.addEventListener("click", joinRoom);
elements.roomCodeInput.addEventListener("input", () => {
  elements.roomCodeInput.value = cleanRoomCode(elements.roomCodeInput.value);
});
elements.roomCodeInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") joinRoom();
});
elements.playerName.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    elements.roomCodeInput.focus();
  }
});
elements.blueDeck.addEventListener("click", drawCard);
elements.redDeck.addEventListener("click", drawCard);
elements.tableViewport.addEventListener("pointerdown", beginViewportPan);
elements.tableViewport.addEventListener("pointermove", moveViewportPan);
elements.tableViewport.addEventListener("pointerup", endViewportPan);
elements.tableViewport.addEventListener("pointercancel", endViewportPan);
for (const button of elements.mobileTableControls.querySelectorAll("button")) {
  button.addEventListener("click", () =>
    focusWorldRegion(button.dataset.cameraFocus),
  );
}
elements.tableZoomOut.addEventListener("click", () =>
  setWorldZoom(worldZoom - 0.2),
);
elements.tableZoomReset.addEventListener("click", () => {
  worldZoom = 1;
  fitWorld();
});
elements.tableZoomIn.addEventListener("click", () =>
  setWorldZoom(worldZoom + 0.2),
);
elements.saveStarLayoutButton.addEventListener("click", saveStarLayout);
elements.resetButton.addEventListener("click", openMapModal);
elements.manualButton.addEventListener("click", () => openManualModal());
elements.historyButton.addEventListener("click", openHistoryModal);
elements.closeMapModal.addEventListener("click", closeMapModal);
elements.mapModal
  .querySelector(".modal-backdrop")
  .addEventListener("click", closeMapModal);
elements.closeManualModal.addEventListener("click", closeManualModal);
elements.manualModal
  .querySelector(".modal-backdrop")
  .addEventListener("click", closeManualModal);
elements.closeHistoryModal.addEventListener("click", closeHistoryModal);
elements.historyModal
  .querySelector(".modal-backdrop")
  .addEventListener("click", closeHistoryModal);
elements.manualPrevious.addEventListener("click", () => {
  activeManualPage -= 1;
  renderManual();
});
elements.manualNext.addEventListener("click", () => {
  activeManualPage += 1;
  renderManual();
});
elements.manualZoomOut.addEventListener("click", () =>
  setManualZoom(manualZoom - 0.25),
);
elements.manualZoomReset.addEventListener("click", () => setManualZoom(1));
elements.manualZoomIn.addEventListener("click", () =>
  setManualZoom(manualZoom + 0.25),
);
for (const tab of elements.manualModal.querySelectorAll(".manual-tab")) {
  tab.addEventListener("click", () => {
    activeManual = tab.dataset.manual;
    activeManualPage = 0;
    renderManual();
  });
}
elements.flipCardButton.addEventListener("click", flipSelectedCard);
elements.viewCardButton.addEventListener("click", viewSelectedCard);
elements.returnCardButton.addEventListener("click", returnSelectedCard);
elements.duplicateStarButton.addEventListener("click", duplicateSelectedStar);
elements.deleteStarButton.addEventListener("click", deleteSelectedStar);
elements.closeCardImageModal.addEventListener("click", closeCardImageModal);
elements.cardImageModal
  .querySelector(".modal-backdrop")
  .addEventListener("click", closeCardImageModal);
document.addEventListener("pointerdown", (event) => {
  if (
    !elements.cardActionMenu.classList.contains("hidden") &&
    !elements.cardActionMenu.contains(event.target)
  ) {
    closeCardActionMenu();
  }
  if (
    !elements.starActionMenu.classList.contains("hidden") &&
    !elements.starActionMenu.contains(event.target)
  ) {
    closeStarActionMenu();
  }
});
window.addEventListener("keydown", (event) => {
  if (elements.manualModal.classList.contains("hidden")) return;
  if (event.key === "Escape") closeManualModal();
  if (event.key === "ArrowLeft" && activeManualPage > 0) {
    activeManualPage -= 1;
    renderManual();
  }
  if (
    event.key === "ArrowRight" &&
    activeManualPage < manuals[activeManual].pages.length - 1
  ) {
    activeManualPage += 1;
    renderManual();
  }
});
window.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  closeCardActionMenu();
  closeStarActionMenu();
  if (!elements.historyModal.classList.contains("hidden")) {
    closeHistoryModal();
  }
  if (!elements.cardImageModal.classList.contains("hidden")) {
    closeCardImageModal();
  }
});
elements.copyInviteButton.addEventListener("click", async () => {
  const roomCode = state?.roomCode || "";
  const copyHandler = (event) => {
    event.clipboardData?.setData("text/plain", roomCode);
    event.preventDefault();
  };
  document.addEventListener("copy", copyHandler);
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {}
  document.removeEventListener("copy", copyHandler);
  if (copied) {
    toast(`房间号 ${roomCode} 已复制`);
    return;
  }
  const input = document.createElement("textarea");
  input.value = roomCode;
  input.setAttribute("readonly", "");
  input.style.position = "fixed";
  input.style.top = "-9999px";
  input.style.left = "-9999px";
  document.body.append(input);
  input.focus();
  input.select();
  input.setSelectionRange(0, input.value.length);
  copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {}
  input.remove();
  if (copied) {
    toast(`房间号 ${roomCode} 已复制`);
    return;
  }
  if (!copied) {
    try {
      if (navigator.clipboard?.writeText) {
        await Promise.race([
          navigator.clipboard.writeText(roomCode),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("clipboard timeout")), 800),
          ),
        ]);
        copied = true;
      }
    } catch {}
  }
  toast(
    copied
      ? `房间号 ${roomCode} 已复制`
      : `复制失败，请手动记住房间号：${roomCode}`,
  );
});
window.addEventListener("resize", fitWorld);
mobileLayoutQuery.addEventListener("change", fitWorld);

socket.on("connect", () => {
  elements.connectionBanner.classList.add("hidden");
  if (state?.roomCode) {
    socket.emit(
      "join-room",
      {
        clientId,
        name: currentName(),
        roomCode: state.roomCode,
      },
      () => {},
    );
  }
});
socket.on("disconnect", () => {
  if (state) elements.connectionBanner.classList.remove("hidden");
});
socket.on("room-state", (nextState) => {
  const enteredNewRoom = !state || state.roomCode !== nextState.roomCode;
  if (enteredNewRoom) {
    seenActivityIds = new Set(
      (nextState.activity || []).map((entry) => entry.id),
    );
  } else {
    for (const entry of nextState.activity || []) {
      if (!seenActivityIds.has(entry.id)) {
        seenActivityIds.add(entry.id);
        toast(entry.message);
      }
    }
  }
  state = nextState;
  if (enteredNewRoom && isMobileLayout()) {
    mobileCameraFocus = nextState.self?.side ? "self" : "map";
  }
  renderState();
});
socket.on("activity", (entry) => {
  const isNew = !seenActivityIds.has(entry.id);
  seenActivityIds.add(entry.id);
  if (state) {
    state.activity ||= [];
    if (!state.activity.some((item) => item.id === entry.id)) {
      state.activity.push(entry);
      if (state.activity.length > 300) state.activity.shift();
    }
    renderActivityHistory();
  }
  if (isNew) toast(entry.message);
});
socket.on("hand-focus", ({ side, index, active }) => {
  if (side !== "blue" && side !== "red") return;
  clearTimeout(handFocusTimers[side]);
  if (active) {
    handFocus[side] = index;
    if (state) renderOpponentHandPreview(side);
    return;
  }
  handFocusTimers[side] = setTimeout(() => {
    handFocus[side] = null;
    if (state) renderOpponentHandPreview(side);
  }, 360);
});
socket.on("object-moved", (movement) => {
  if (!state) return;
  const object = state.game.objects.find((entry) => entry.id === movement.id);
  if (!object) return;
  Object.assign(object, movement);
  const element = elements.objectLayer.querySelector(
    `[data-object-id="${CSS.escape(movement.id)}"]`,
  );
  if (element) updateObjectElement(element, object);
});

async function initialize() {
  elements.playerName.value =
    localStorage.getItem("toyBattlePlayerName") || "";
  const queryRoom = cleanRoomCode(new URLSearchParams(location.search).get("room"));
  elements.roomCodeInput.value = queryRoom;
  try {
    const response = await fetch("/api/config");
    config = await response.json();
    renderMapChoices();
    fitWorld();
  } catch {
    showError("无法加载游戏配置，请确认服务器已启动。");
  }
}

initialize();
