// Token Maker (tokenmaker.uk) inside the token editor: it is shown at its embed
// address in a frame, gets the page's picture, and hands back the finished
// token as a PNG, which createToken turns into an Owlbear token. The messages
// are Token Maker's own (src/token-maker/embed/embedBridge.ts in its repository):
//
//   Token Maker → here  READY     it is ready for a picture
//   here → Token Maker  LOAD      a picture, with the token's name and size
//   Token Maker → here  LOADED    the picture is in (or ERROR)
//   here → Token Maker  EXPORT    make the token as a PNG
//   Token Maker → here  EXPORTED  the PNG, its size in pixels and grid squares, and the token's name (or ERROR)
//   Token Maker → here  SUBMIT    its "Add to Owlbear" button was clicked
//   Token Maker → here  STATE     the token's name and size, and whether it has a picture
//
// Only messages from that frame, from Token Maker's origin, are taken, and
// every message to it goes only to that origin.

import type { SizeCategory } from "@lkob/shared";

/** Where Token Maker is served; a build can point at another copy (VITE_TOKEN_MAKER_URL). */
export const TOKEN_MAKER_URL = (import.meta.env.VITE_TOKEN_MAKER_URL || "https://tokenmaker.uk").replace(/\/+$/, "");
export const TOKEN_MAKER_ORIGIN = new URL(TOKEN_MAKER_URL).origin;
export const TOKEN_MAKER_EMBED_URL = `${TOKEN_MAKER_URL}/token-maker/embed`;

const READY = "tokenmaker:embed-ready";
const LOAD = "tokenmaker:embed-load";
const LOADED = "tokenmaker:embed-loaded";
const EXPORT = "tokenmaker:embed-export";
const EXPORTED = "tokenmaker:embed-exported";
const ERROR = "tokenmaker:embed-error";
const SUBMIT = "tokenmaker:embed-submit";
const STATE = "tokenmaker:embed-state";

/** The token as Token Maker has it now. */
export interface TokenMakerState {
  name: string;
  /** Grid squares across. */
  squares: number;
  hasArt: boolean;
}

export interface ExportedToken {
  png: Blob;
  width: number;
  height: number;
  name: string;
  /** Grid squares across: the token's footprint on the map. */
  squares: number;
  /** Parts Token Maker couldn't load, so the token was made without them; null when complete. */
  warning: string | null;
}

export interface LoadRequest {
  image: Blob;
  fileName: string;
  /** Sent with the first picture only, so later pictures keep the user's own name and size. */
  name?: string;
  size?: { preset: SizeCategory | "custom"; squares?: number };
}

/** How long to wait for an export (the AI cut-out may download its model first) and for anything else. */
const EXPORT_TIMEOUT_MS = 180_000;
const TIMEOUT_MS = 30_000;

type Pending = { resolve: (data: Record<string, unknown>) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> };

export class TokenMakerBridge {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly onMessage: (e: MessageEvent) => void;
  ready = false;

  constructor(
    private readonly frame: () => Window | null,
    private readonly handlers: { onReady: () => void; onSubmit: () => void; onState: (state: TokenMakerState) => void },
    private readonly origin = TOKEN_MAKER_ORIGIN,
  ) {
    this.onMessage = (e) => this.receive(e);
    window.addEventListener("message", this.onMessage);
  }

  dispose(): void {
    window.removeEventListener("message", this.onMessage);
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("The token editor closed."));
    }
    this.pending.clear();
  }

  private receive(e: MessageEvent): void {
    const source = this.frame();
    if (!source || e.source !== source || e.origin !== this.origin) return;
    const data = e.data as Record<string, unknown> | null;
    if (!data || typeof data !== "object" || typeof data.type !== "string") return;
    switch (data.type) {
      case READY:
        this.ready = true;
        this.handlers.onReady();
        return;
      case SUBMIT:
        this.handlers.onSubmit();
        return;
      case STATE:
        this.handlers.onState({
          name: typeof data.name === "string" ? data.name : "",
          squares: typeof data.squares === "number" && data.squares > 0 ? data.squares : 1,
          hasArt: data.hasArt === true,
        });
        return;
      case LOADED:
      case EXPORTED:
      case ERROR: {
        const id = typeof data.id === "number" ? data.id : -1;
        const p = this.pending.get(id);
        if (!p) return;
        this.pending.delete(id);
        clearTimeout(p.timer);
        if (data.type === ERROR) p.reject(new Error(typeof data.message === "string" ? data.message : "Token Maker couldn't do that."));
        else p.resolve(data);
      }
    }
  }

  private request(message: Record<string, unknown>, timeoutMs = TIMEOUT_MS): Promise<Record<string, unknown>> {
    const target = this.frame();
    if (!target || !this.ready) return Promise.reject(new Error("Token Maker hasn't loaded yet."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Token Maker didn't answer. Try again."));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      target.postMessage({ ...message, id }, this.origin);
    });
  }

  /** Puts a picture in Token Maker as the token's art. */
  async load(req: LoadRequest): Promise<void> {
    await this.request({ type: LOAD, image: req.image, fileName: req.fileName, name: req.name, size: req.size, hostName: "Owlbear" });
  }

  /** Makes the token: a PNG at `pxPerSquare` pixels per grid square, no side over `maxSide`. */
  async export(pxPerSquare: number, maxSide: number): Promise<ExportedToken> {
    const data = await this.request({ type: EXPORT, pxPerSquare, maxSide }, EXPORT_TIMEOUT_MS);
    if (!(data.png instanceof Blob)) throw new Error("Token Maker sent no picture.");
    const squares = typeof data.squares === "number" && data.squares > 0 ? data.squares : 1;
    const width = typeof data.width === "number" ? data.width : 0;
    return {
      png: data.png,
      width,
      height: typeof data.height === "number" ? data.height : width,
      name: typeof data.name === "string" ? data.name : "",
      squares,
      warning: typeof data.warning === "string" ? data.warning : null,
    };
  }
}
