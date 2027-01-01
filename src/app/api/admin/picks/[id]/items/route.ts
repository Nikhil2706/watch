import { requireAdmin } from "@/lib/admin-auth";
import { describePick } from "@/lib/pick-admin";
import { orderLeavingByHand, sortLeavingAgain } from "@/lib/folder-removals";
import { addPickItem, getPick, LEAVING_PICK_ID, listPickItems, setPickItemOrder } from "@/lib/picks";
import { pathFromEpisodeKey } from "@/lib/episode-key";
import { getGroupedPathMap } from "@/lib/library-curation";
import { matchTitle } from "@/lib/scraping/match";
import { optionalInt, optionalString, readJsonBody, ValidationError } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/admin/picks/{id}/items
 *   { title, year?, imdb_id?, href? }
 *
 * `href` is what the console's library search hands back: "/collection/{id}"
 * marks a show, anything else a film. An `imdb_id` that is an episode key
 * (episode-key.ts) marks one episode of a show. A title typed with no search result
 * behind it is matched here, and kept unmatched if the library does not have
 * it — it joins the pick when it arrives.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  if (!getPick(id)) {
    return Response.json({ error: "not_found", message: "No such pick." }, { status: 404, headers: NO_STORE });
  }

  try {
    const body = await readJsonBody(request);
    const title = optionalString(body, "title");
    if (!title || !title.trim()) throw new ValidationError("title is required.");
    const year = optionalInt(body, "year") ?? null;
    // Read whole: an episode key carries a file path, and optionalString
    // cuts at 200 characters.
    // Empty is "none": the search hands a show with no linked series an empty id.
    const explicitImdbId =
      typeof body.imdb_id === "string" && body.imdb_id.length > 0 && body.imdb_id.length <= 2000 ? body.imdb_id : null;
    const groupId = optionalString(body, "href")?.match(/^\/collection\/([^/?#]+)/)?.[1] ?? null;

    const existing = listPickItems(id);
    const alreadyThere = () => new ValidationError(`“${title.trim()}” is already in this pick.`);

    // An episode arrives from the library search under its episode key.
    const episodePath = pathFromEpisodeKey(explicitImdbId);
    if (episodePath) {
      if (existing.some((i) => i.kind === "episode" && i.item_path === episodePath)) throw alreadyThere();
      addPickItem(id, {
        kind: "episode",
        itemPath: episodePath,
        groupId: getGroupedPathMap().get(episodePath)?.groupId ?? null,
        rawTitle: title.trim(),
      });
    } else if (groupId) {
      if (existing.some((i) => i.kind === "show" && i.group_id === groupId)) throw alreadyThere();
      addPickItem(id, { kind: "show", groupId, imdbId: explicitImdbId, rawTitle: title.trim() });
    } else {
      const imdbId = explicitImdbId ?? (await matchTitle(title, year)).imdbId;
      if (imdbId && existing.some((i) => i.kind === "film" && i.imdb_id === imdbId)) throw alreadyThere();
      addPickItem(id, { kind: "film", imdbId, rawTitle: title.trim(), rawYear: year });
    }
    return Response.json(
      { ok: true, items: await describePick(id) },
      { status: 201, headers: NO_STORE },
    );
  } catch (error) {
    if (error instanceof ValidationError) {
      return Response.json({ error: "invalid_request", message: error.message }, { status: 400, headers: NO_STORE });
    }
    console.error("[admin/picks/items] add failed:", error);
    return Response.json(
      { error: "internal_error", message: "Could not add the title." },
      { status: 500, headers: NO_STORE },
    );
  }
}

/**
 * PUT /api/admin/picks/{id}/items
 *   { ids, moved? }                   the new order, and which titles were moved to get it
 *   { by_leaving: "all" | [ids] }     Leaving soon: these go back to their place by leaving date
 *
 * `moved` matters in Leaving soon, which sorts itself: those titles stay where
 * they were put. Without it, every title counts as moved.
 */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const denied = requireAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  if (!getPick(id)) {
    return Response.json({ error: "not_found", message: "No such pick." }, { status: 404, headers: NO_STORE });
  }

  try {
    const body = await readJsonBody(request);
    const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
    const again = body.by_leaving;
    if (again !== undefined) {
      if (id !== LEAVING_PICK_ID) throw new ValidationError("Only Leaving soon is ordered by leaving date.");
      if (again !== "all" && !isIds(again)) throw new ValidationError("by_leaving must be \"all\" or an array of item ids.");
      await sortLeavingAgain(again);
      return Response.json({ ok: true, items: await describePick(id) }, { headers: NO_STORE });
    }
    const { ids, moved = ids } = body;
    if (!isIds(ids)) throw new ValidationError("ids must be an array of item ids.");
    if (!isIds(moved)) throw new ValidationError("moved must be an array of item ids.");
    if (id === LEAVING_PICK_ID) await orderLeavingByHand(ids, moved);
    else setPickItemOrder(id, ids);
    return Response.json({ ok: true, items: await describePick(id) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ValidationError) {
      return Response.json({ error: "invalid_request", message: error.message }, { status: 400, headers: NO_STORE });
    }
    console.error("[admin/picks/items] reorder failed:", error);
    return Response.json(
      { error: "internal_error", message: "Could not save the order." },
      { status: 500, headers: NO_STORE },
    );
  }
}
