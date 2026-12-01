// Development stand-in for Owlbear Rodeo (open a page with `?mock` on the dev
// server). The scene lives in localStorage so the popover and editor frames
// share it, which lets the full import flow run in a normal browser tab.

import type { Item } from "@owlbear-rodeo/sdk";
import { TOKEN_LABEL_FONT, type Platform, type TokenItemSpec } from "./types";

const SCENE = "lkob.mock.scene";
const SCENE_META = "lkob.mock.sceneMeta";
const ROOM_META = "lkob.mock.roomMeta";
const BUS = "lkob.mock.bus";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value));
  window.dispatchEvent(new StorageEvent("storage", { key }));
}

function onKey(key: string, cb: () => void): () => void {
  const handler = (e: StorageEvent) => e.key === key && cb();
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}

function log(message: string): void {
  const el = document.getElementById("mock-log");
  if (el) el.textContent = message;
  console.info(`[mock OBR] ${message}`);
}

const params = new URLSearchParams(location.search);

/** Shows another extension page in a floating frame on the top window, as Owlbear would. */
function mockFrame(id: string, src: string, position: Record<string, string>): void {
  const top = window.top!.document;
  top.getElementById(id)?.remove();
  const frame = top.createElement("iframe");
  frame.id = id;
  frame.src = src;
  Object.assign(frame.style, {
    position: "fixed", border: "0", borderRadius: "12px", background: "#222639", boxShadow: "0 20px 60px rgba(0,0,0,.6)", zIndex: "1000",
    ...position,
  });
  top.body.appendChild(frame);
}

export const mockPlatform: Platform = {
  kind: "mock",
  async whenReady() {},
  async getRole() {
    return params.get("role") === "player" ? "PLAYER" : "GM";
  },
  async isSceneReady() {
    return params.get("scene") !== "none";
  },
  onSceneReadyChange: () => () => {},
  async getItems() {
    if (params.get("fail") === "items") throw new Error("Mock: scene items unavailable");
    return read<Item[]>(SCENE, []);
  },
  onItemsChange(cb) {
    return onKey(SCENE, () => cb(read<Item[]>(SCENE, [])));
  },
  async addItems(items) {
    write(SCENE, [...read<Item[]>(SCENE, []), ...items]);
    log(`Added ${items.map((i) => i.name).join(", ")}`);
  },
  async getSelection() {
    const id = params.get("item");
    return id ? [id] : [];
  },
  async updateItems(ids, update) {
    const items = read<Item[]>(SCENE, []);
    update(items.filter((i) => ids.includes(i.id)));
    write(SCENE, items);
  },
  async selectAndFocus(ids) {
    log(`Selected ${ids.join(", ")}`);
  },
  async gridDpi() {
    return 150;
  },
  async snap(position) {
    return { x: Math.round(position.x / 75) * 75, y: Math.round(position.y / 75) * 75 };
  },
  async viewportCenter() {
    return { x: 1000, y: 700 };
  },
  async getSceneMetadata() {
    return read(SCENE_META, {});
  },
  async setSceneMetadata(update) {
    write(SCENE_META, { ...read(SCENE_META, {}), ...update });
  },
  async getRoomMetadata() {
    return read(ROOM_META, {});
  },
  async setRoomMetadata(update) {
    write(ROOM_META, { ...read(ROOM_META, {}), ...update });
  },
  async notify(message, variant = "DEFAULT") {
    log(`${variant}: ${message}`);
  },
  async openEditor(query) {
    query.set("mock", "1");
    const frame = document.createElement("iframe");
    frame.id = "mock-modal";
    frame.src = `editor.html?${query}`;
    Object.assign(frame.style, {
      position: "fixed", inset: "24px", width: "calc(100vw - 48px)", height: "calc(100vh - 48px)",
      border: "0", borderRadius: "12px", background: "#2c2f3d", boxShadow: "0 20px 60px rgba(0,0,0,.6)", zIndex: "1000",
    });
    window.top!.document.body.appendChild(frame);
  },
  async closeEditor() {
    window.top!.document.getElementById("mock-modal")?.remove();
  },
  roomId: () => "mock-room",
  async openModal(id, url, width, height) {
    const target = new URL(url);
    target.searchParams.set("mock", "1");
    mockFrame(`mock-${id}`, target.href, { left: "50%", top: "50%", width: `min(${width}px, calc(100vw - 48px))`, height: `min(${height}px, calc(100vh - 48px))`, transform: "translate(-50%, -50%)" });
  },
  async closeModal(id) {
    window.top!.document.getElementById(`mock-${id}`)?.remove();
  },
  async openSidePanel(id, url, maxWidth) {
    const target = new URL(url);
    target.searchParams.set("mock", "1");
    mockFrame(`mock-${id}`, target.href, { right: "8px", top: "8px", bottom: "8px", width: `${maxWidth}px` });
  },
  async resizeSidePanel(id, width) {
    const next = Math.round(Math.min(window.top!.innerWidth - 16, Math.max(320, width)));
    const frame = window.top!.document.getElementById(`mock-${id}`);
    if (frame) frame.style.width = `${next}px`;
    return next;
  },
  async closeSidePanel(id) {
    window.top!.document.getElementById(`mock-${id}`)?.remove();
  },
  async openAction() {
    log("Popover opened");
  },
  async saveToOwlbearStorage(spec) {
    log(`Owlbear's upload dialog would open for ${spec.name} (${spec.dpi} dpi).`);
  },
  buildTokenItem(spec: TokenItemSpec): Item {
    return {
      id: crypto.randomUUID(),
      type: "IMAGE",
      name: spec.name,
      visible: spec.visible,
      locked: false,
      createdUserId: "mock-gm",
      zIndex: Date.now(),
      lastModified: new Date().toISOString(),
      lastModifiedUserId: "mock-gm",
      position: spec.position,
      rotation: 0,
      scale: { x: 1, y: 1 },
      metadata: spec.metadata,
      layer: spec.layer,
      image: spec.image,
      grid: { dpi: spec.dpi, offset: { x: spec.image.width / 2, y: spec.image.height / 2 } },
      text: { type: "PLAIN", plainText: spec.name, richText: [], style: { ...TOKEN_LABEL_FONT } },
      textItemType: "LABEL",
    } as unknown as Item;
  },
  async startPlacement(request) {
    log(`Placement started for ${request.item.name}; click-to-place is simulated by adding at (0, 0).`);
    await this.addItems([{ ...request.item, position: { x: 0, y: 0 } }]);
  },
  async sendLocal(channel, data) {
    write(BUS, { channel, data, at: Date.now() });
  },
  async sendToRoom(channel, data) {
    log(`Sent to the room on ${channel}: ${JSON.stringify(data)}`);
  },
  async playerName() {
    return "Mock GM";
  },
  async playerId() {
    return "mock-player";
  },
  onLocal(channel, cb) {
    return onKey(BUS, () => {
      const msg = read<{ channel: string; data: unknown } | null>(BUS, null);
      if (msg?.channel === channel) cb(msg.data);
    });
  },
  async getTheme() {
    // Owlbear Rodeo's own palettes.
    return params.get("theme") === "light"
      ? { mode: "LIGHT", paper: "#ffffff", background: "#e9e8f0", text: "rgba(0, 0, 0, 0.87)", textSecondary: "rgba(0, 0, 0, 0.6)" }
      : { mode: "DARK", paper: "#222639", background: "#1e2231", text: "#ffffff", textSecondary: "rgba(255, 255, 255, 0.7)" };
  },
  onThemeChange: () => () => {},
};
