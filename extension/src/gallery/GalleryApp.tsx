// A page's pictures in a window of their own: a grid of thumbnails, and any
// one of them enlarged to fill the window, with the arrow keys moving between
// them. Pictures come through the authenticated proxy, as everywhere else:
// the GM's whole page, or a player's public page with the GM's say-so.

import type { PageDetails, PageImage } from "@lkob/shared";
import { ChevronLeft, ChevronRight, ImageOff, Images, LockKeyhole, Maximize2, Minimize2, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiClient, describeError } from "../lib/api";
import { playerApi, readAccess } from "../lib/playerAccess";
import { loadSettings } from "../lib/settings";
import { GALLERY_MODAL_ID } from "../platform/channels";
import type { Platform } from "../platform/types";
import { AppHeader, Banner, Button, Empty, IconButton, Spinner, useTheme } from "../ui/components";
import { useAuthedImage } from "../ui/useAuthedImage";

const params = new URLSearchParams(location.search);
const projectId = params.get("project") ?? "";
const resourceId = params.get("resource") ?? "";
const name = params.get("name") ?? "LegendKeeper page";
const player = params.get("player") === "1";

function Thumb({
  api,
  image,
  index,
  onOpen,
  onReady,
}: {
  api: ApiClient;
  image: PageImage;
  index: number;
  onOpen: () => void;
  onReady: (url: string | null) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const state = useAuthedImage(api, projectId, resourceId, image.id, attempt);
  const url = state.status === "ready" ? state.url : null;
  useEffect(() => onReady(url), [url, onReady]);
  const failed = state.status === "error";
  return (
    <button
      type="button"
      className="image-card gallery-card"
      aria-label={`Enlarge ${image.label}`}
      title={image.documentName ? `${image.label} · ${image.documentName}` : image.label}
      style={{ animationDelay: `${Math.min(index, 12) * 30}ms` }}
      onClick={() => (failed ? setAttempt((a) => a + 1) : onOpen())}
    >
      <div className="thumb">
        {state.status === "loading" && <div className="skeleton" />}
        {url && <img src={url} alt={image.alt ?? image.label} draggable={false} />}
        {failed && (
          <div className="thumb-error">
            <ImageOff aria-hidden />
            <span>{state.message}</span>
            {state.retryable && <span className="faint small">Click to try again</span>}
          </div>
        )}
      </div>
      <div className="caption">{image.label}</div>
    </button>
  );
}

export function GalleryApp({ platform }: { platform: Platform }) {
  useTheme(platform);
  const api = useMemo(() => {
    if (player) return playerApi(readAccess(platform.roomId()));
    const settings = loadSettings();
    return settings.backendUrl && settings.accessToken ? new ApiClient(settings) : null;
  }, [platform]);
  const [page, setPage] = useState<PageDetails | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<number | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    setError(null);
    api
      .page(projectId, resourceId, attempt > 0, controller.signal)
      .then(setPage)
      .catch((err: unknown) => !controller.signal.aborted && setError(err));
    return () => controller.abort();
  }, [api, attempt]);

  const images = page?.images ?? [];
  const close = () => void platform.closeModal(GALLERY_MODAL_ID);
  const step = useCallback((by: number) => setOpen((i) => (i === null || !images.length ? i : (i + by + images.length) % images.length)), [images.length]);
  const ready = useCallback((id: string, url: string | null) => setUrls((u) => {
    if ((u[id] ?? null) === url) return u;
    const next = { ...u };
    if (url) next[id] = url;
    else delete next[id];
    return next;
  }), []);
  const onReady = useMemo(() => new Map(images.map((image) => [image.id, (url: string | null) => ready(image.id, url)])), [images, ready]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (open === null) close();
        else setOpen(null);
      } else if (open !== null && e.key === "ArrowRight") step(1);
      else if (open !== null && e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const current = open !== null ? images[open] : undefined;
  let body;
  if (!api) {
    body = (
      <Empty icon={<LockKeyhole />} title={player ? "Ask the GM first" : "Connect LegendKeeper first"}>
        {player
          ? "Pictures come through the GM's server. Ask the GM from the LegendKeeper popover to search pages and make tokens."
          : "Set up the server and password in the LegendKeeper popover's Settings."}
      </Empty>
    );
  } else if (error !== null) {
    body = (
      <Banner tone="danger" title="Couldn't load this page" actions={<Button size="sm" onClick={() => setAttempt((a) => a + 1)}>Retry</Button>}>
        {describeError(error)}
      </Banner>
    );
  } else if (!page) {
    body = (
      <div className="empty">
        <Spinner large />
      </div>
    );
  } else if (images.length === 0) {
    body = (
      <Empty icon={<ImageOff />} title="No pictures on this page">
        Add an image block or a sidebar image in LegendKeeper, then refresh.
      </Empty>
    );
  } else {
    body = (
      <div className="scroll" style={{ height: "100%" }}>
        <div className="image-grid gallery-grid">
          {images.map((image, index) => (
            <Thumb key={image.id} api={api} image={image} index={index} onOpen={() => setOpen(index)} onReady={onReady.get(image.id)!} />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <AppHeader
        title={<span title={page?.name ?? name}>{page?.name ?? name}</span>}
        sub={page ? `${images.length} picture${images.length === 1 ? "" : "s"}` : "Pictures"}
      >
        <IconButton label="Refresh from LegendKeeper" disabled={!api || (!page && error === null)} onClick={() => setAttempt((a) => a + 1)}>
          <RefreshCw />
        </IconButton>
        <IconButton label="Close" onClick={close}>
          <X />
        </IconButton>
      </AppHeader>
      <main className="app-body" style={{ position: "relative" }}>
        {body}
      </main>
      {current && (
        <div className="gallery-zoom" role="dialog" aria-label={current.label}>
          <div className="gallery-zoom-bar">
            <IconButton label="Back to all pictures" onClick={() => setOpen(null)}>
              <Minimize2 />
            </IconButton>
            <span className="gallery-zoom-title">
              <Images size={13} aria-hidden /> {current.label}
              {current.documentName && !current.label.includes(current.documentName) ? <span className="faint"> · {current.documentName}</span> : null}
              <span className="faint"> · {(open ?? 0) + 1} of {images.length}</span>
            </span>
            <span className="faint small gallery-zoom-hint">Scroll to zoom, drag to move</span>
            {urls[current.id] && (
              <a className="btn btn-sm" href={urls[current.id]} target="_blank" rel="noopener noreferrer" title="Open the picture at full size in a new tab">
                <Maximize2 /> Full size
              </a>
            )}
            <IconButton label="Close" onClick={close}>
              <X />
            </IconButton>
          </div>
          {urls[current.id] ? (
            <ZoomView key={current.id} url={urls[current.id]} alt={current.alt ?? current.label} />
          ) : (
            <div className="gallery-zoom-stage">
              <Spinner large />
            </div>
          )}
          {images.length > 1 && (
            <>
              <IconButton className="gallery-nav gallery-prev" label="Previous picture" onClick={() => step(-1)}>
                <ChevronLeft />
              </IconButton>
              <IconButton className="gallery-nav gallery-next" label="Next picture" onClick={() => step(1)}>
                <ChevronRight />
              </IconButton>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const MAX_ZOOM = 8;

/**
 * One picture filling the window, fitted whole. The scroll wheel zooms in
 * and out around the pointer; when zoomed in, dragging moves the picture and
 * a double-click fits it again.
 */
function ZoomView({ url, alt }: { url: string; alt: string }) {
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 });
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  // Not React's onWheel: that listener is passive, and the page mustn't scroll as well.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const box = el.getBoundingClientRect();
      const px = e.clientX - box.left;
      const py = e.clientY - box.top;
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
      setView((v) => {
        const scale = Math.min(MAX_ZOOM, Math.max(1, v.scale * factor));
        if (scale === 1) return { scale: 1, x: 0, y: 0 };
        // Keep the point under the pointer where it is.
        const k = scale / v.scale;
        return clampView({ scale, x: px - (px - v.x) * k, y: py - (py - v.y) * k }, box.width, box.height);
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (view.scale === 1 || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    const box = e.currentTarget.getBoundingClientRect();
    setView((v) => clampView({ ...v, x: v.x + dx, y: v.y + dy }, box.width, box.height));
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  return (
    <div
      ref={stage}
      className={`gallery-zoom-stage${view.scale > 1 ? " zoomed" : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={() => setView({ scale: 1, x: 0, y: 0 })}
    >
      <img
        src={url}
        alt={alt}
        draggable={false}
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
      />
      {view.scale > 1 && <span className="gallery-zoom-level">{Math.round(view.scale * 100)}%</span>}
    </div>
  );
}

/** Keeps a zoomed picture covering the stage: it can't be dragged away from the edges. */
function clampView(v: { scale: number; x: number; y: number }, width: number, height: number) {
  const minX = width - width * v.scale;
  const minY = height - height * v.scale;
  return { scale: v.scale, x: Math.min(0, Math.max(minX, v.x)), y: Math.min(0, Math.max(minY, v.y)) };
}
