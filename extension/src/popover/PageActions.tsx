// The three buttons on a search result: read the page, look through its
// pictures, or see its tokens and make new ones from its art.

import { BookOpen, CircleUserRound, Images } from "lucide-react";
import { describeOpenError, openGallery, openPageById } from "../lib/open";
import type { Platform } from "../platform/types";
import { IconButton } from "../ui/components";
import type { PageRef } from "./SearchView";

export function PageActions({
  platform,
  projectId,
  page,
  player = false,
  onTokens,
}: {
  platform: Platform;
  projectId: string;
  page: PageRef;
  player?: boolean;
  onTokens: () => void;
}) {
  return (
    <>
      <IconButton
        label={`Open “${page.name}”`}
        onClick={() =>
          void openPageById(platform, { resourceId: page.id, name: page.name }).catch((err: unknown) => platform.notify(describeOpenError(err), "ERROR"))
        }
      >
        <BookOpen />
      </IconButton>
      <IconButton label={`Pictures on “${page.name}”`} onClick={() => void openGallery(platform, projectId, page, player)}>
        <Images />
      </IconButton>
      <IconButton label={`Tokens for “${page.name}”`} onClick={onTokens}>
        <CircleUserRound />
      </IconButton>
    </>
  );
}
