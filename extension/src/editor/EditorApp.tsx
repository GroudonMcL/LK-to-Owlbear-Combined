// The token editor: Token Maker (tokenmaker.uk) in a frame, with the page's
// pictures and the Owlbear choices beside it. Token Maker does the look (frame,
// colour, cut-out, effects, label) and the creature size; this window sends it
// the picture and turns what it hands back into a linked Owlbear token.

import { footprintCells, type PageDetails, type PageImage, type SizeCategory } from "@lkob/shared";
import { ImageOff, RefreshCw, Wand2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiClient, ApiError, describeError } from "../lib/api";
import { createToken } from "../lib/createToken";
import { lookupExisting } from "../lib/existing";
import { newImportId } from "../lib/links";
import { dropAccess, playerApi, readAccess } from "../lib/playerAccess";
import { saveSettings, useSettings, type Placement, type TokenHosting } from "../lib/settings";
import { TOKEN_MAKER_EMBED_URL, TOKEN_MAKER_URL, TokenMakerBridge, type TokenMakerState } from "../lib/tokenMaker";
import type { Platform } from "../platform/types";
import { Banner, BrandMark, Button, Field, IconButton, Segmented, Spinner, useTheme } from "../ui/components";
import { useAuthedImage } from "../ui/useAuthedImage";

const params = new URLSearchParams(location.search);
/** A player making a token: public pages only, saved to their own Owlbear storage, never hidden. */
const player = params.get("player") === "1";

/** The extension server takes tokens up to 2048 px a side. */
const MAX_SIDE = 2048;
/** How long Token Maker may take to start before the window says it can't reach it. */
const LOAD_TIMEOUT_MS = 25_000;

type Layer = "CHARACTER" | "MOUNT" | "PROP";
type DupPrompt = null | { kind: "exists"; count: number } | { kind: "unknown"; message: string };
type FrameState = "loading" | "ready" | "failed";

const SQUARE_LABEL = (n: number) => (n < 1 ? `${n} square` : `${n}×${n} squares`);

/** One of the page's pictures, to send to Token Maker. */
function PictureThumb({ api, projectId, resourceId, image, selected, onSelect }: { api: ApiClient; projectId: string; resourceId: string; image: PageImage; selected: boolean; onSelect: () => void }) {
  const state = useAuthedImage(api, projectId, resourceId, image.id);
  return (
    <button type="button" className="strip-thumb" aria-pressed={selected} aria-label={`Use ${image.label}`} title={image.label} onClick={onSelect}>
      {state.status === "ready" ? <img src={state.url} alt="" draggable={false} /> : state.status === "error" ? <ImageOff /> : <span className="skeleton" />}
    </button>
  );
}

export function EditorApp({ platform }: { platform: Platform }) {
  useTheme(platform);
  const settings = useSettings();
  const projectId = params.get("p") ?? "";
  const resourceId = params.get("r") ?? "";
  const api = useMemo(
    () =>
      player ? playerApi(readAccess(platform.roomId())) : settings.backendUrl && settings.accessToken ? new ApiClient(settings) : null,
    [platform, settings.backendUrl, settings.accessToken],
  );

  const [page, setPage] = useState<PageDetails | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [imageId, setImageId] = useState(params.get("i") ?? "");
  const [attempt, setAttempt] = useState(0);
  const image = useAuthedImage(api, projectId, resourceId, imageId || null, attempt);

  const [layer, setLayer] = useState<Layer>("CHARACTER");
  const [visible, setVisible] = useState(true);
  const [hosting, setHosting] = useState<TokenHosting>(settings.hosting);
  const [placement, setPlacement] = useState<Placement>(settings.placement);
  const [pxPerSquare, setPxPerSquare] = useState(settings.exportSize);
  const [hostingAvailable, setHostingAvailable] = useState(true);

  // Token Maker in its frame.
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [frameKey, setFrameKey] = useState(0);
  const [frameState, setFrameState] = useState<FrameState>("loading");
  const [tm, setTm] = useState<TokenMakerState | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const sentFirst = useRef(false);
  const sentImage = useRef<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [dupPrompt, setDupPrompt] = useState<DupPrompt>(null);
  const creatingRef = useRef(false);
  // The popover already asked when the GM chose "Create another".
  const allowDuplicate = useRef(params.get("dup") === "1");
  const importId = useMemo(newImportId, []);

  // Page details: title, pictures, detected size.
  useEffect(() => {
    if (!api) return;
    api
      .page(projectId, resourceId)
      .then((details) => {
        setPage(details);
        setImageId((id) => id || details.images[0]?.id || "");
      })
      .catch((err) => {
        setPageError(describeError(err));
        if (player && err instanceof ApiError && err.code === "UNAUTHORIZED") dropAccess(platform.roomId());
      });
    api
      .health()
      .then((h) => setHostingAvailable(h.tokenHosting))
      .catch(() => undefined);
  }, [api, platform, projectId, resourceId]);

  const createRef = useRef<() => Promise<void>>(async () => undefined);
  const bridge = useMemo(
    () =>
      new TokenMakerBridge(() => frameRef.current?.contentWindow ?? null, {
        onReady: () => setFrameState("ready"),
        onSubmit: () => void createRef.current(),
        onState: setTm,
      }),
    // A reloaded frame gets a new bridge.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [frameKey],
  );
  useEffect(() => () => bridge.dispose(), [bridge]);

  // Token Maker never said it was ready: offline, blocked, or the address is wrong.
  useEffect(() => {
    if (frameState !== "loading") return;
    const timer = setTimeout(() => setFrameState((s) => (s === "loading" ? "failed" : s)), LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [frameState, frameKey]);

  const reloadFrame = () => {
    sentImage.current = null;
    setTm(null);
    setFrameState("loading");
    setFrameKey((k) => k + 1);
  };

  // Send the chosen picture once both it and Token Maker are ready. The first one brings the page's name and size.
  useEffect(() => {
    if (frameState !== "ready" || image.status !== "ready" || !page || sentImage.current === imageId) return;
    sentImage.current = imageId;
    const first = !sentFirst.current;
    sentFirst.current = true;
    const category: SizeCategory = page.size?.category ?? "medium";
    const label = page.images.find((i) => i.id === imageId)?.label ?? page.name;
    setSending(true);
    setSendError(null);
    bridge
      .load({
        image: image.blob,
        fileName: `${label}.${(image.blob.type.split("/")[1] || "png").replace("jpeg", "jpg")}`,
        ...(first
          ? {
              name: page.name,
              size:
                category === "gargantuan" && settings.gargantuanCells !== 4
                  ? { preset: "custom", squares: footprintCells(category, { gargantuanCells: settings.gargantuanCells }) }
                  : { preset: category },
            }
          : {}),
      })
      .catch((err: unknown) => {
        sentImage.current = null;
        setSendError(describeError(err));
      })
      .finally(() => setSending(false));
  }, [bridge, frameState, image, imageId, page, settings.gargantuanCells]);

  const onHosting = (value: TokenHosting) => {
    setHosting(value);
    saveSettings({ hosting: value });
  };
  const onPlacement = (value: Placement) => {
    setPlacement(value);
    saveSettings({ placement: value });
  };
  const onPx = (value: 256 | 512 | 1024) => {
    setPxPerSquare(value);
    saveSettings({ exportSize: value });
  };

  const close = useCallback(() => void platform.closeEditor(), [platform]);
  const effectiveHosting: TokenHosting = player ? "owlbear" : hosting;

  const create = async () => {
    if (creatingRef.current || !page || frameState !== "ready" || !tm?.hasArt) return;
    creatingRef.current = true;
    setCreating(true);
    setCreateError(null);
    setWarning(null);
    try {
      if (!(await platform.isSceneReady())) throw new Error("Open a scene in Owlbear Rodeo first.");
      if (!allowDuplicate.current) {
        const existing = await lookupExisting(platform, projectId, resourceId, page.name);
        if (existing.kind === "error") {
          setDupPrompt({ kind: "unknown", message: existing.message });
          return;
        }
        if (existing.kind === "ready" && existing.here.length > 0) {
          setDupPrompt({ kind: "exists", count: existing.here.length });
          return;
        }
      }
      setDupPrompt(null);
      const token = await bridge.export(pxPerSquare, MAX_SIDE);
      if (token.warning) setWarning(token.warning);
      const name = token.name.trim() || page.name;
      const result = await createToken(platform, api, {
        projectId,
        resourceId,
        pageTitle: page.name,
        name,
        png: token.png,
        pixelSize: token.width,
        cells: token.squares,
        layer,
        visible: player ? true : visible,
        hosting: effectiveHosting,
        placement,
        importId,
      });
      if (result.status === "saved") {
        await platform.notify(`Save ${name} in Owlbear's dialog, then drag it from Assets onto the map.`, "INFO");
      }
      if (result.status === "created" || result.status === "already-created") {
        await platform.notify(`Created ${name}.`, "SUCCESS");
      }
      close();
    } catch (err) {
      setCreateError(describeError(err));
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  };
  createRef.current = create;

  // Escape closes (keys pressed inside Token Maker stay there).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target instanceof HTMLInputElement)) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  let notice = null;
  if (!api) {
    notice = player ? (
      <Banner tone="warn" title="Not allowed yet">Ask the GM again from the LegendKeeper popover: their permission has run out.</Banner>
    ) : (
      <Banner tone="warn" title="Not connected">Connect LegendKeeper in the extension's Settings first.</Banner>
    );
  } else if (image.status === "error") {
    notice = (
      <Banner tone="danger" title="This picture couldn't be loaded" actions={image.retryable && <Button size="sm" onClick={() => setAttempt((a) => a + 1)}>Retry</Button>}>
        {image.message}
      </Banner>
    );
  } else if (sendError) {
    notice = (
      <Banner tone="danger" title="Token Maker couldn't open this picture" actions={<Button size="sm" onClick={() => { setSendError(null); setAttempt((a) => a + 1); }}>Retry</Button>}>
        {sendError}
      </Banner>
    );
  }

  const ready = frameState === "ready" && !!tm?.hasArt && !sending;

  return (
    <div className="editor">
      <div className="editor-main">
        <div className="tm-stage">
          <iframe
            key={frameKey}
            ref={frameRef}
            className="tm-frame"
            title="Token Maker"
            src={TOKEN_MAKER_EMBED_URL}
            allow="clipboard-write"
            referrerPolicy="no-referrer"
          />
          {frameState !== "ready" && (
            <div className="tm-cover">
              {frameState === "loading" ? (
                <div className="row muted">
                  <Spinner /> Opening Token Maker…
                </div>
              ) : (
                <Banner tone="danger" title="Token Maker didn't open" actions={<Button size="sm" icon={<RefreshCw />} onClick={reloadFrame}>Try again</Button>}>
                  The token editor is Token Maker, from {new URL(TOKEN_MAKER_URL).host}. Check your connection, and that nothing in the browser blocks that site.
                </Banner>
              )}
            </div>
          )}
          {frameState === "ready" && sending && (
            <div className="tm-sending row muted small">
              <Spinner /> Sending the picture…
            </div>
          )}
        </div>

        <aside className="panel" aria-label="Owlbear token">
          <div className="panel-head">
            <BrandMark />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="eyebrow">Owlbear token</div>
              <h1 className="title" title={page?.name}>{page?.name ?? (pageError ? "Page unavailable" : "Loading…")}</h1>
            </div>
            <IconButton label="Close editor" onClick={close}>
              <X />
            </IconButton>
          </div>
          <div className="panel-scroll scroll stack">
            {pageError && <Banner tone="danger" title="Couldn't load the page">{pageError}</Banner>}
            {notice}
            {api && page && page.images.length > 0 && (
              <Field label="Picture" hint="From the page. Token Maker can also take one of your own.">
                <div className="image-strip image-strip-wrap">
                  {page.images.map((img) => (
                    <PictureThumb key={img.id} api={api} projectId={projectId} resourceId={resourceId} image={img} selected={img.id === imageId} onSelect={() => setImageId(img.id)} />
                  ))}
                </div>
              </Field>
            )}
            {page && page.images.length === 0 && <div className="small muted">This page has no pictures. Add one in Token Maker.</div>}
            <Field label="Layer">
              <Segmented
                label="Layer"
                fill
                value={layer}
                onChange={setLayer}
                options={[
                  { value: "CHARACTER", label: "Character" },
                  { value: "MOUNT", label: "Mount" },
                  { value: "PROP", label: "Prop" },
                ]}
              />
            </Field>
            {!player && (
              <label className="check">
                <input type="checkbox" checked={!visible} onChange={(e) => setVisible(!e.target.checked)} />
                Hidden from players
              </label>
            )}
            <Field label="Resolution" hint="Pixels per grid square. Big tokens are kept to 2048 px.">
              <Segmented label="Resolution" fill value={pxPerSquare} onChange={onPx} options={([256, 512, 1024] as const).map((n) => ({ value: n, label: `${n}` }))} />
            </Field>
            {player ? (
              <div className="small muted">Owlbear asks where to save the token in your storage. Then drag it from Assets onto the map; it links to this page.</div>
            ) : (
              <Field label="Image hosting" hint={hosting === "owlbear" ? "Owlbear asks where to save the token. Then drag it from Assets onto the map; it links to this page." : undefined}>
                <Segmented
                  label="Image hosting"
                  fill
                  value={hosting}
                  onChange={onHosting}
                  options={[
                    { value: "backend", label: hostingAvailable ? "Extension server" : "Server (off)" },
                    { value: "owlbear", label: "Owlbear storage" },
                  ]}
                />
              </Field>
            )}
            {!player && hosting === "backend" && (
              <Field label="Placement">
                <Segmented
                  label="Placement"
                  fill
                  value={placement}
                  onChange={onPlacement}
                  options={[
                    { value: "center", label: "Centre of view" },
                    { value: "manual", label: "Click to place" },
                  ]}
                />
              </Field>
            )}
          </div>
          <div className="panel-foot">
            <div className="summary">
              <strong>{tm?.name || page?.name || "Token"}</strong>
              <span className="faint small">
                {tm ? SQUARE_LABEL(tm.squares) : "Size from Token Maker"} · {pxPerSquare} px a square · {effectiveHosting === "owlbear" ? "Owlbear storage" : placement === "manual" ? "click to place" : "centre of view"}
              </span>
            </div>
            {dupPrompt && (
              <Banner
                tone="warn"
                title={dupPrompt.kind === "exists" ? (dupPrompt.count === 1 ? "A token for this page already exists." : `${dupPrompt.count} tokens for this page exist.`) : "Couldn't check for existing tokens"}
                actions={
                  <>
                    <Button
                      size="sm"
                      onClick={() => {
                        allowDuplicate.current = true;
                        setDupPrompt(null);
                        void create();
                      }}
                    >
                      Create another anyway
                    </Button>
                    <Button size="sm" variant="ghost" onClick={close}>
                      Cancel
                    </Button>
                  </>
                }
              >
                {dupPrompt.kind === "unknown" && dupPrompt.message}
              </Banner>
            )}
            {createError && !dupPrompt && (
              <Banner tone="danger" title="Token not created">
                {createError}
              </Banner>
            )}
            {warning && !createError && !dupPrompt && <Banner tone="warn">{warning}</Banner>}
            <div className="panel-actions">
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button
                variant="primary"
                icon={<Wand2 />}
                loading={creating}
                disabled={!page || !ready}
                onClick={() => void create()}
                title="Create the token in Owlbear (Token Maker's Add to Owlbear button does the same)"
              >
                {createError ? "Try again" : "Create token"}
              </Button>
            </div>
          </div>
        </aside>
      </div>

    </div>
  );
}
